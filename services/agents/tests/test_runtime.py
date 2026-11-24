"""Runtime stores used for queue status, drafts and insights events."""

from __future__ import annotations

from pathlib import Path

import pytest

from govnav_agents.runtime import JsonDocStore, JsonlLog


def test_doc_store_round_trip(tmp_path: Path) -> None:
    store = JsonDocStore(tmp_path / "docs")
    assert store.get("missing") is None
    assert store.all() == []
    store.put("ds-kuruwita", {"status": "busy", "name": "කුරුවිට"})
    assert store.get("ds-kuruwita") == {"status": "busy", "name": "කුරුවිට"}
    store.put("ds-kuruwita", {"status": "normal"})
    assert store.all() == [{"status": "normal"}]
    assert store.delete("ds-kuruwita") is True
    assert store.delete("ds-kuruwita") is False


@pytest.mark.parametrize("bad", ["", "../etc/passwd", "a/b", "UPPER", "x.json"])
def test_doc_store_rejects_unsafe_ids(tmp_path: Path, bad: str) -> None:
    with pytest.raises(ValueError):
        JsonDocStore(tmp_path).get(bad)


def test_jsonl_log_skips_torn_lines(tmp_path: Path) -> None:
    log = JsonlLog(tmp_path / "events" / "events.jsonl")
    assert list(log) == []
    log.append({"type": "ask", "lang": "si"})
    log.append({"type": "ask", "lang": "ta"})
    with log.path.open("a", encoding="utf-8") as fh:
        fh.write('{"type": "ask", "la')  # simulated crash mid-write
    assert [e["lang"] for e in log] == ["si", "ta"]
