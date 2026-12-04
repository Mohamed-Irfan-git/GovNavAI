"""Runtime state in Firestore (D-035), checked against a small in-memory stand-in."""

from __future__ import annotations

import datetime as dt
import itertools
from typing import Any

import pytest

from govnav_agents import runtime
from govnav_agents.insights.store import InsightsStore
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.offices.queue import QueueBook
from govnav_agents.runtime import FirestoreDocStore, FirestoreEventLog, JsonDocStore, doc_store
from govnav_agents.schemas import QueueStatus
from govnav_agents.settings import Settings

_ids = itertools.count()


class _Snap:
    def __init__(self, ref: _Ref) -> None:
        self.reference, self.id = ref, ref.id
        self.exists = ref.id in ref.col.docs
        self._data = dict(ref.col.docs.get(ref.id, {}))

    def to_dict(self) -> dict[str, Any] | None:
        return dict(self._data) if self.exists else None


class _Ref:
    def __init__(self, col: _Col, doc_id: str) -> None:
        self.col, self.id = col, doc_id

    def get(self) -> _Snap:
        return _Snap(self)

    def set(self, data: dict[str, Any]) -> None:
        self.col.docs[self.id] = dict(data)

    def delete(self) -> None:
        self.col.docs.pop(self.id, None)


class _Col:
    def __init__(self) -> None:
        self.docs: dict[str, dict[str, Any]] = {}
        self.filters: list[Any] = []

    def document(self, doc_id: str) -> _Ref:
        return _Ref(self, doc_id)

    def add(self, data: dict[str, Any]) -> None:
        self.docs[f"auto{next(_ids)}"] = dict(data)

    def where(self, *, filter: Any) -> _Col:
        q = _Col()
        q.docs, q.filters = self.docs, [*self.filters, filter]
        return q

    def stream(self) -> list[_Snap]:
        ops = {">=": lambda a, b: a >= b, "<": lambda a, b: a < b}
        return [
            _Snap(_Ref(self, i))
            for i, d in list(self.docs.items())
            if all(ops[f.op_string](d[f.field_path], f.value) for f in self.filters)
        ]


class FakeFirestore:
    def __init__(self) -> None:
        self.cols: dict[str, _Col] = {}

    def collection(self, name: str) -> _Col:
        return self.cols.setdefault(name, _Col())


def test_doc_store_round_trip() -> None:
    db = FakeFirestore()
    store = FirestoreDocStore(db, "runtime_queue")
    assert store.get("ds-kuruwita") is None
    store.put("ds-kuruwita", {"status": "busy"})
    store.put("gn-ekneligoda", {"status": "normal"})
    assert store.get("ds-kuruwita") == {"status": "busy"}
    assert store.ids() == ["ds-kuruwita", "gn-ekneligoda"]
    assert store.all() == [{"status": "busy"}, {"status": "normal"}]
    assert store.delete("ds-kuruwita") is True
    assert store.delete("ds-kuruwita") is False
    with pytest.raises(ValueError):
        store.get("../etc")  # the same id rule as the file store


def test_backend_is_chosen_by_settings(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    local = Settings(_env_file=None)  # type: ignore[call-arg]
    assert isinstance(doc_store(local, "queue", tmp_path), JsonDocStore)
    db = FakeFirestore()
    monkeypatch.setattr(runtime, "firestore_client", lambda project: db)
    cloud = Settings(_env_file=None, GOVNAV_RUNTIME_BACKEND="firestore", GOOGLE_CLOUD_PROJECT="p")  # type: ignore[call-arg]
    store = doc_store(cloud, "queue", tmp_path)
    store.put("x1", {"a": 1})
    assert db.cols["runtime_queue"].docs == {"x1": {"a": 1}}
    assert not (tmp_path / "queue").exists()


def test_queue_status_survives_a_restart() -> None:
    db = FakeFirestore()
    kb = LocalKnowledgeBase()
    office = kb.offices()[0]
    QueueBook(kb, FirestoreDocStore(db, "runtime_queue")).set(office.id, QueueStatus.BUSY, "Officer Perera")
    # A new instance (after scale-to-zero or a new revision) reads it back.
    fresh = LocalKnowledgeBase()
    assert QueueBook(fresh, FirestoreDocStore(db, "runtime_queue")).load() == 1


def test_insights_events_in_firestore() -> None:
    log = FirestoreEventLog(FakeFirestore(), "runtime_insights_events")
    store = InsightsStore(folder=None, log=log)  # type: ignore[arg-type]
    t0 = dt.datetime(2026, 12, 1, 5, 0, tzinfo=dt.UTC)
    store.append({"at": t0.isoformat(), "kind": "ask", "sample": True})
    store.append({"at": (t0 + dt.timedelta(days=3)).isoformat(), "kind": "visit"})
    assert [e["kind"] for e in store.events(t0 + dt.timedelta(days=1), None)] == ["visit"]
    assert all("_at" not in e for e in store.events())
    assert store.remove_where(lambda e: bool(e.get("sample"))) == 1
    assert [e["kind"] for e in store.events()] == ["visit"]
