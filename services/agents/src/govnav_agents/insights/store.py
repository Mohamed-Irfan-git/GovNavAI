"""Anonymous insights events and their aggregation for the officer dashboard.

Two kinds of event are appended to a JSON Lines file per UTC month
(``RUNTIME_DIR/insights/events-YYYY-MM.jsonl``):

* ``ask``: one per answered or declined question. It records only the language,
  input variety, intent, procedure id, decline reason, mode and latency. **Only for
  declined questions** the question text is kept, after :func:`clean_question`
  (NIC numbers, phone numbers, e-mails and any other run of six or more digits
  redacted, whitespace collapsed, at most
  160 characters), because that is what lets officers fix gaps in the knowledge base.
  Unsafe declines keep no text at all.
* ``visit``: a self-reported first-visit outcome, from the citizen (My requests) or an
  officer (Counter view). It holds no ids of any person.

Session ids, IP addresses, user agents and answers are never recorded. Seeded demo
events carry ``"sample": true`` so the dashboard can say "Includes sample data".
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path
from typing import Any, Literal

from govnav_agents import runtime
from govnav_agents.runtime import FirestoreEventLog, JsonlLog
from govnav_agents.schemas import (
    AnswerCard,
    AskRequest,
    AskResponse,
    CountRow,
    DailyRow,
    DeclineCard,
    DeclineRow,
    FirstVisitStats,
    InputVariety,
    InsightsSummary,
    Lang,
    VisitFeedback,
)
from govnav_agents.sl.formats import redact

log = logging.getLogger(__name__)

SL_TZ = dt.timezone(dt.timedelta(hours=5, minutes=30), name="Asia/Colombo")
WINDOWS = (7, 30, 90)
EXAMPLE_MAX_CHARS = 160
MAX_EXAMPLES = 5
TOP_PROCEDURES = 10
# Declines whose question text is kept for officers. "unsafe" questions are never stored.
KEEP_TEXT_REASONS = frozenset({"low_confidence", "out_of_scope", "error"})

Reporter = Literal["citizen", "officer"]
Clock = Callable[[], dt.datetime]
_FILE_RE = re.compile(r"^events-(\d{4})-(\d{2})\.jsonl$")
_WS = re.compile(r"\s+")
# Belt and braces after sl.formats.redact: any other run of 6+ digits (a landline, a
# spaced-out NIC, an account or reference number, a date) could point to a person.
_LONG_NUMBER = re.compile(r"(?<!\d)\d(?:[ .\-/]?\d){5,}(?!\d)")


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _iso(at: dt.datetime) -> str:
    return at.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _parse_at(value: Any) -> dt.datetime | None:
    if not isinstance(value, str):
        return None
    try:
        at = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=dt.UTC)


def clean_question(text: str) -> str:
    """Redact identifiers, collapse whitespace and cap the length of a declined question."""
    cleaned = _LONG_NUMBER.sub("[NUMBER]", _WS.sub(" ", redact(text))).strip()
    if len(cleaned) > EXAMPLE_MAX_CHARS:
        cleaned = cleaned[: EXAMPLE_MAX_CHARS - 1].rstrip() + "…"
    return cleaned


def ask_event(req: AskRequest, resp: AskResponse, at: dt.datetime) -> dict[str, Any]:
    """The anonymous record of one /v1/ask turn."""
    card = resp.card
    declined = isinstance(card, DeclineCard)
    reason = card.reason if isinstance(card, DeclineCard) else None
    event: dict[str, Any] = {
        "type": "ask",
        "at": _iso(at),
        "language": resp.language.value,
        "variety": resp.input_variety.value,
        "intent": resp.intent.value,
        "procedureId": card.procedure_id if isinstance(card, AnswerCard) else None,
        "declined": declined,
        "reason": reason,
        "mode": resp.mode,
        "latencyMs": resp.latency_ms,
    }
    if declined and reason in KEEP_TEXT_REASONS:
        event["question"] = clean_question(req.message)
    return event


def visit_event(fb: VisitFeedback, reporter: Reporter, at: dt.datetime) -> dict[str, Any]:
    return {
        "type": "visit",
        "at": _iso(at),
        "procedureId": fb.procedure_id,
        "success": fb.success,
        # A reason only explains a failed first visit.
        "reason": fb.reason.value if fb.reason and not fb.success else None,
        "language": fb.language.value,
        "officeId": fb.office_id,
        "reporter": reporter,
    }


def window_dates(days: int, now: dt.datetime) -> tuple[dt.date, dt.date]:
    """Sri Lanka calendar dates covered by a ``days``-long window ending today."""
    until = now.astimezone(SL_TZ).date()
    return until - dt.timedelta(days=days - 1), until


def _counts(counter: Counter[str], order: Iterable[str] | None = None) -> list[CountRow]:
    if order is not None:
        return [CountRow(key=k, count=counter.get(k, 0)) for k in order]
    return [CountRow(key=k, count=n) for k, n in sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))]


def summarize(events: Iterable[dict[str, Any]], since: dt.date, until: dt.date) -> InsightsSummary:
    """Aggregate events whose Sri Lanka date falls in ``since..until`` (inclusive)."""
    daily_q: Counter[dt.date] = Counter()
    daily_d: Counter[dt.date] = Counter()
    top: Counter[str] = Counter()
    decline_counts: Counter[str] = Counter()
    decline_examples: dict[str, list[tuple[dt.datetime, str]]] = {}
    languages: Counter[str] = Counter()
    varieties: Counter[str] = Counter()
    reporters: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    answered = declined = reports = successes = 0
    sample = False

    for e in events:
        at = _parse_at(e.get("at"))
        if at is None:
            continue
        day = at.astimezone(SL_TZ).date()
        if not since <= day <= until:
            continue
        kind = e.get("type")
        if kind == "ask":
            is_declined = bool(e.get("declined"))
            procedure_id = e.get("procedureId")
            if not is_declined and not procedure_id:
                continue  # greetings are not questions
            sample = sample or e.get("sample") is True
            daily_q[day] += 1
            languages[str(e.get("language"))] += 1
            varieties[str(e.get("variety"))] += 1
            if is_declined:
                declined += 1
                daily_d[day] += 1
                reason = str(e.get("reason") or "low_confidence")
                decline_counts[reason] += 1
                question = e.get("question")
                if isinstance(question, str) and question.strip():
                    decline_examples.setdefault(reason, []).append((at, question.strip()))
            else:
                answered += 1
                top[str(procedure_id)] += 1
        elif kind == "visit":
            sample = sample or e.get("sample") is True
            reports += 1
            reporters[str(e.get("reporter") or "citizen")] += 1
            if e.get("success") is True:
                successes += 1
            elif e.get("reason"):
                reasons[str(e["reason"])] += 1

    decline_rows: list[DeclineRow] = []
    for reason, n in sorted(decline_counts.items(), key=lambda kv: (-kv[1], kv[0])):
        seen: set[str] = set()
        examples: list[str] = []
        for _, q in sorted(decline_examples.get(reason, []), key=lambda x: x[0], reverse=True):
            key = q.casefold()
            if key in seen:
                continue
            seen.add(key)
            examples.append(q)
            if len(examples) == MAX_EXAMPLES:
                break
        decline_rows.append(DeclineRow(reason=reason, count=n, examples=examples))

    span = (until - since).days + 1
    daily = [
        DailyRow(date=d, questions=daily_q.get(d, 0), declines=daily_d.get(d, 0))
        for d in (since + dt.timedelta(days=i) for i in range(span))
    ]
    return InsightsSummary(
        since=since,
        until=until,
        total_questions=answered + declined,
        answered=answered,
        declined=declined,
        top_procedures=_counts(top)[:TOP_PROCEDURES],
        declines=decline_rows,
        languages=_counts(languages, [lang.value for lang in Lang]),
        varieties=_counts(varieties, [v.value for v in InputVariety]),
        first_visit=FirstVisitStats(
            reports=reports,
            successes=successes,
            rate=round(successes / reports, 4) if reports else None,
            by_reporter=_counts(reporters, ["citizen", "officer"]),
            reasons=_counts(reasons),
        ),
        daily=daily,
        sample_data=sample,
    )


class InsightsStore:
    """Monthly JSONL files of anonymous events, plus the dashboard aggregation."""

    def __init__(self, folder: Path, clock: Clock = utc_now, log: FirestoreEventLog | None = None) -> None:
        self.folder = folder
        self.clock = clock
        self.remote = log  # Firestore on Cloud Run (D-035); the month files otherwise

    def _log(self, year: int, month: int) -> JsonlLog:
        return JsonlLog(self.folder / f"events-{year:04d}-{month:02d}.jsonl")

    def append(self, event: dict[str, Any]) -> None:
        at = _parse_at(event.get("at"))
        if at is None:
            raise ValueError("event needs an ISO 'at' timestamp")
        at = at.astimezone(dt.UTC)
        if self.remote is not None:
            self.remote.append(event, at)
            return
        self._log(at.year, at.month).append(event)

    def record_ask(self, req: AskRequest, resp: AskResponse) -> None:
        self.append(ask_event(req, resp, self.clock()))

    def record_visit(self, fb: VisitFeedback, reporter: Reporter) -> None:
        self.append(visit_event(fb, reporter, self.clock()))

    def _files(self) -> list[Path]:
        if not self.folder.is_dir():
            return []
        return sorted(p for p in self.folder.iterdir() if _FILE_RE.match(p.name))

    def events(
        self, start: dt.datetime | None = None, end: dt.datetime | None = None
    ) -> Iterator[dict[str, Any]]:
        """Events from the month files that can overlap ``start..end`` (UTC); unfiltered by time."""
        if self.remote is not None:
            yield from self.remote.events(start, end)
            return
        lo = (start.year, start.month) if start else (0, 0)
        hi = (end.year, end.month) if end else (9999, 12)
        for path in self._files():
            m = _FILE_RE.match(path.name)
            assert m is not None
            if lo <= (int(m.group(1)), int(m.group(2))) <= hi:
                yield from JsonlLog(path)

    def summary(self, days: int = 30) -> InsightsSummary:
        if days not in WINDOWS:
            raise ValueError(f"days must be one of {WINDOWS}")
        since, until = window_dates(days, self.clock())
        start = dt.datetime.combine(since, dt.time(), SL_TZ).astimezone(dt.UTC)
        end = dt.datetime.combine(until + dt.timedelta(days=1), dt.time(), SL_TZ).astimezone(dt.UTC)
        return summarize(self.events(start, end), since, until)

    def remove_where(self, predicate: Callable[[dict[str, Any]], bool]) -> int:
        """Rewrite every month file without matching events (used to clear sample data).

        Holds the runtime log lock (re-entrant) so an in-process append cannot slip in
        between the read and the atomic replace. Files with nothing to remove are left as is.
        """
        if self.remote is not None:
            return self.remote.remove_where(predicate)
        removed = 0
        with runtime._LOCK:
            for path in self._files():
                kept: list[str] = []
                dropped = 0
                for row in JsonlLog(path):
                    if predicate(row):
                        dropped += 1
                    else:
                        kept.append(json.dumps(row, ensure_ascii=False, separators=(",", ":")))
                if not dropped:
                    continue
                removed += dropped
                tmp = path.with_suffix(".jsonl.tmp")
                tmp.write_text("".join(line + "\n" for line in kept), encoding="utf-8", newline="\n")
                os.replace(tmp, path)
        return removed
