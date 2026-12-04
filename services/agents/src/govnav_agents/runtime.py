"""Small, process-safe local stores for mutable runtime state.

The knowledge base (``data/``) is reviewed, versioned content. Runtime state is
different: queue status toggled at the counter, procedure drafts awaiting approval,
and anonymous insights events. Locally it lives under ``RUNTIME_DIR`` (gitignored);
with ``GOVNAV_RUNTIME_BACKEND=firestore`` (Cloud Run) the same interfaces are backed by
Firestore, so it survives restarts, scale-to-zero and new revisions (D-035).

Nothing personal is written here. Callers redact before they record.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
import threading
from collections.abc import Callable, Iterator
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from govnav_agents.settings import Settings

log = logging.getLogger(__name__)

_LOCK = threading.RLock()


_ID_CHARS = frozenset("abcdefghijklmnopqrstuvwxyz0123456789-_")


def check_id(doc_id: str) -> str:
    if not doc_id or any(c not in _ID_CHARS for c in doc_id):
        raise ValueError("invalid document id")
    return doc_id


class DocStore(Protocol):
    """JSON documents keyed by a slug id."""

    def get(self, doc_id: str) -> dict[str, Any] | None: ...
    def put(self, doc_id: str, doc: dict[str, Any]) -> None: ...
    def delete(self, doc_id: str) -> bool: ...
    def all(self) -> list[dict[str, Any]]: ...
    def ids(self) -> list[str]: ...


class JsonDocStore:
    """A folder of JSON documents keyed by a slug id (one file per document)."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder

    def _path(self, doc_id: str) -> Path:
        return self.folder / f"{check_id(doc_id)}.json"

    def ids(self) -> list[str]:
        with _LOCK:
            if not self.folder.is_dir():
                return []
            return sorted(p.stem for p in self.folder.glob("*.json"))

    def get(self, doc_id: str) -> dict[str, Any] | None:
        path = self._path(doc_id)
        with _LOCK:
            if not path.is_file():
                return None
            data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
            return data

    def put(self, doc_id: str, doc: dict[str, Any]) -> None:
        path = self._path(doc_id)
        with _LOCK:
            self.folder.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + chr(10), encoding="utf-8")
            os.replace(tmp, path)  # atomic on POSIX and Windows

    def delete(self, doc_id: str) -> bool:
        path = self._path(doc_id)
        with _LOCK:
            if path.is_file():
                path.unlink()
                return True
            return False

    def all(self) -> list[dict[str, Any]]:
        with _LOCK:
            if not self.folder.is_dir():
                return []
            out: list[dict[str, Any]] = []
            for p in sorted(self.folder.glob("*.json")):
                out.append(json.loads(p.read_text(encoding="utf-8")))
            return out


class JsonlLog:
    """Append-only JSON Lines log (one event per line)."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def append(self, event: dict[str, Any]) -> None:
        line = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
        with _LOCK:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8", newline=chr(10)) as fh:
                fh.write(line + chr(10))

    def __iter__(self) -> Iterator[dict[str, Any]]:
        with _LOCK:
            if not self.path.is_file():
                return iter(())
            lines = self.path.read_text(encoding="utf-8").splitlines()
        rows: list[dict[str, Any]] = []
        for line in lines:
            if not line.strip():
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                continue  # a torn last line after a crash must not break the dashboard
        return iter(rows)


class FirestoreDocStore:
    """The same documents in a Firestore collection (one document per id)."""

    def __init__(self, client: Any, collection: str) -> None:
        self.col = client.collection(collection)

    def get(self, doc_id: str) -> dict[str, Any] | None:
        snap = self.col.document(check_id(doc_id)).get()
        return dict(snap.to_dict() or {}) if snap.exists else None

    def put(self, doc_id: str, doc: dict[str, Any]) -> None:
        self.col.document(check_id(doc_id)).set(doc)

    def delete(self, doc_id: str) -> bool:
        ref = self.col.document(check_id(doc_id))
        if not ref.get().exists:
            return False
        ref.delete()
        return True

    def ids(self) -> list[str]:
        return sorted(str(snap.id) for snap in self.col.stream())

    def all(self) -> list[dict[str, Any]]:
        snaps = sorted(self.col.stream(), key=lambda s: str(s.id))
        return [dict(s.to_dict() or {}) for s in snaps]


AT_FIELD = "_at"  # the event time as a Firestore timestamp, for range queries


class FirestoreEventLog:
    """Anonymous insights events in a Firestore collection (one document per event)."""

    def __init__(self, client: Any, collection: str) -> None:
        self.col = client.collection(collection)

    def append(self, event: dict[str, Any], at: dt.datetime) -> None:
        self.col.add({**event, AT_FIELD: at})

    def events(
        self, start: dt.datetime | None = None, end: dt.datetime | None = None
    ) -> Iterator[dict[str, Any]]:
        from google.cloud.firestore_v1.base_query import FieldFilter

        query = self.col
        if start is not None:
            query = query.where(filter=FieldFilter(AT_FIELD, ">=", start))
        if end is not None:
            query = query.where(filter=FieldFilter(AT_FIELD, "<", end))
        for snap in query.stream():
            row = dict(snap.to_dict() or {})
            row.pop(AT_FIELD, None)
            yield row

    def remove_where(self, predicate: Callable[[dict[str, Any]], bool]) -> int:
        removed = 0
        for snap in self.col.stream():
            row = dict(snap.to_dict() or {})
            row.pop(AT_FIELD, None)
            if predicate(row):
                snap.reference.delete()
                removed += 1
        return removed


@lru_cache(maxsize=2)
def firestore_client(project: str | None) -> Any:
    from google.cloud import firestore

    return firestore.Client(project=project)


def uses_firestore(settings: Settings) -> bool:
    return settings.runtime_backend == "firestore"


def doc_store(settings: Settings, name: str, base: Path) -> DocStore:
    """``name`` documents: Firestore collection ``runtime_<name>``, or ``base/<name>/*.json``."""
    if uses_firestore(settings):
        log.info("runtime store %s: Firestore collection runtime_%s", name, name)
        return FirestoreDocStore(firestore_client(settings.google_cloud_project), f"runtime_{name}")
    return JsonDocStore(base / name)
