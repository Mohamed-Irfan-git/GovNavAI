"""Small, process-safe local stores for mutable runtime state.

The knowledge base (``data/``) is reviewed, versioned content. Runtime state is
different: queue status toggled at the counter, procedure drafts awaiting approval,
and anonymous insights events. Locally it lives under ``RUNTIME_DIR`` (gitignored);
on Cloud Run the same interfaces are backed by Firestore (M4).

Nothing personal is written here. Callers redact before they record.
"""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

_LOCK = threading.RLock()


class JsonDocStore:
    """A folder of JSON documents keyed by a slug id (one file per document)."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder

    def _path(self, doc_id: str) -> Path:
        if not doc_id or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789-_" for c in doc_id):
            raise ValueError("invalid document id")
        return self.folder / f"{doc_id}.json"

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
