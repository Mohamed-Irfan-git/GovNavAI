"""Seed the officer Insights dashboard with synthetic, clearly marked demo events.

Run it with the agents service's environment, from ``services/agents``::

    uv run python ../../scripts/insights/seed_demo.py --days 30     # write ~300 sample events
    uv run python ../../scripts/insights/seed_demo.py --clear       # remove every sample event

Options: ``--days N`` (window to spread events over, default 30), ``--count N`` (number of
ask events, default 300; visit reports are added at roughly one per five asks),
``--seed N`` (random seed, default 2026, so runs are reproducible) and ``--dir PATH``
(insights folder; default ``$GOVNAV_RUNTIME_DIR/insights``, i.e.
``services/agents/.runtime/insights``).

What it writes: every event carries ``"sample": true``, so the dashboard shows an
"Includes sample data" banner and ``--clear`` can remove exactly these rows while real
events stay. Seeding first clears earlier sample events, so running it twice does not
double the numbers. Procedure and office ids are read from the real knowledge base in
``data/``. The mix is Sinhala-heavy with some Tamil, English, Singlish and Tanglish. The
declined questions are invented, non-personal questions about services the knowledge base
does not cover yet (passport renewal, driving licence, EPF ...), and the visit outcomes are
made up. Nothing here describes a real person.
"""

from __future__ import annotations

import argparse
import datetime as dt
import random
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from govnav_agents import paths
from govnav_agents.insights.store import SL_TZ, InsightsStore, clean_question
from govnav_agents.kb.repository import LocalKnowledgeBase

# (language, input variety) -> weight. Sinhala-heavy, as in Ratnapura district.
VARIETIES: list[tuple[tuple[str, str], int]] = [
    (("si", "si"), 44),
    (("si", "singlish"), 18),
    (("ta", "ta"), 17),
    (("ta", "tanglish"), 5),
    (("en", "en"), 16),
]

# Procedure id -> relative popularity. Ids not in the knowledge base are skipped.
POPULARITY: dict[str, int] = {
    "income-certificate": 22,
    "character-certificate": 15,
    "residence-certificate": 14,
    "birth-certificate-copy": 13,
    "nic-application": 12,
    "senior-citizen-id": 8,
    "death-certificate-copy": 5,
    "marriage-certificate-copy": 5,
    "land-deed-extract": 4,
}

# Invented questions the knowledge base cannot answer yet, by language.
GAP_QUESTIONS: dict[str, list[str]] = {
    "si": [
        "විදේශ ගමන් බලපත්‍රය අලුත් කරන්නේ කොහොමද?",
        "රියදුරු බලපත්‍රය නැති වුණොත් මොකද කරන්නේ?",
        "සමෘද්ධි ප්‍රතිලාභ ඉල්ලන්නේ කොහොමද?",
        "EPF මුදල් ගන්න මොනවද ඕනේ?",
    ],
    "singlish": [
        "passport eka renew karanne kohomada",
        "driving licence eka renew karanna mona documents da ona",
        "business registration ekak karanne kohenda",
        "vehicle eka transfer karanna ona deval mokakda",
    ],
    "ta": [
        "கடவுச்சீட்டை எப்படி புதுப்பிப்பது?",
        "ஓட்டுநர் உரிமம் புதுப்பிக்க என்ன ஆவணங்கள் தேவை?",
        "வாக்காளர் பட்டியலில் பெயர் சேர்ப்பது எப்படி?",
    ],
    "tanglish": [
        "passport renew panna enna venum",
        "driving licence eppadi edukkiradhu",
    ],
    "en": [
        "How do I renew my passport?",
        "How can I get a duplicate driving licence?",
        "How do I register a small business?",
        "Where do I apply for an EPF withdrawal?",
    ],
}

OUT_OF_SCOPE: dict[str, list[str]] = {
    "si": ["හෙට රත්නපුරේ කාලගුණය කොහොමද?"],
    "singlish": ["ada cricket match eka kawda dinanne"],
    "ta": ["இன்று மழை பெய்யுமா?"],
    "tanglish": ["inniki match yaar jeyippanga"],
    "en": ["What is the weather in Ratnapura tomorrow?", "Write me a poem about Adam's Peak"],
}

# Why a first visit failed, by weight.
VISIT_REASONS: list[tuple[str, int]] = [
    ("missing_document", 50),
    ("wrong_office", 18),
    ("office_closed", 12),
    ("wrong_form", 10),
    ("other", 10),
]


def _pick(rng: random.Random, weighted: Sequence[tuple[Any, int]]) -> Any:
    values = [v for v, _ in weighted]
    weights = [w for _, w in weighted]
    return rng.choices(values, weights=weights, k=1)[0]


def _moment(rng: random.Random, days: int, now: dt.datetime) -> dt.datetime:
    """A time within the window, mostly in office hours, a bit quieter at weekends."""
    local_now = now.astimezone(SL_TZ)
    today = local_now.date()
    for _ in range(200):
        day = today - dt.timedelta(days=rng.randrange(days))
        if day.weekday() >= 5 and rng.random() < 0.6:
            continue
        hour = rng.choices(range(6, 22), weights=[1, 2, 5, 8, 9, 8, 6, 7, 8, 7, 5, 3, 3, 2, 2, 1], k=1)[0]
        at = dt.datetime.combine(day, dt.time(hour, rng.randrange(60), rng.randrange(60)), SL_TZ)
        if at <= now:
            return at.astimezone(dt.UTC)
    # No office-hours moment in the window has passed yet (e.g. --days 1 just after
    # midnight in Sri Lanka): fall back to a moment earlier today, so this always ends.
    midnight = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    since_midnight = int((local_now - midnight).total_seconds())
    return (local_now - dt.timedelta(seconds=rng.randrange(since_midnight + 1))).astimezone(dt.UTC)


def _iso(at: dt.datetime) -> str:
    return at.isoformat(timespec="seconds").replace("+00:00", "Z")


def generate(
    *,
    days: int,
    count: int,
    now: dt.datetime,
    procedure_ids: Sequence[str],
    office_ids: Sequence[str],
    rng: random.Random,
) -> list[dict[str, Any]]:
    """Synthetic ask and visit events (all ``sample: true``), oldest first."""
    popular = [(pid, POPULARITY.get(pid, 2)) for pid in procedure_ids]
    events: list[dict[str, Any]] = []
    for _ in range(count):
        language, variety = _pick(rng, VARIETIES)
        at = _moment(rng, days, now)
        roll = rng.random()
        event: dict[str, Any] = {
            "type": "ask",
            "at": _iso(at),
            "language": language,
            "variety": variety,
            "mode": "offline",
            "latencyMs": rng.randint(350, 2400),
            "sample": True,
        }
        if roll < 0.04:  # greetings: recorded, but not counted as questions
            event |= {"intent": "greeting", "procedureId": None, "declined": False, "reason": None}
        elif roll < 0.14:  # a gap in the knowledge base
            event |= {"intent": "procedure_info", "procedureId": None, "declined": True}
            event |= {
                "reason": "low_confidence",
                "question": clean_question(rng.choice(GAP_QUESTIONS[variety])),
            }
        elif roll < 0.17:
            event |= {"intent": "out_of_scope", "procedureId": None, "declined": True}
            event |= {"reason": "out_of_scope", "question": clean_question(rng.choice(OUT_OF_SCOPE[variety]))}
        elif roll < 0.18:  # unsafe declines never keep their text
            event |= {"intent": "out_of_scope", "procedureId": None, "declined": True, "reason": "unsafe"}
        else:
            intent = _pick(rng, [("procedure_info", 6), ("checklist", 3), ("office", 2), ("form", 1)])
            event |= {"intent": intent, "procedureId": _pick(rng, popular), "declined": False, "reason": None}
        events.append(event)

    for _ in range(max(1, count // 5)):
        success = rng.random() < 0.72
        event = {
            "type": "visit",
            "at": _iso(_moment(rng, days, now)),
            "procedureId": _pick(rng, popular),
            "success": success,
            "reason": None if success else _pick(rng, VISIT_REASONS),
            "language": _pick(rng, [("si", 62), ("ta", 22), ("en", 16)]),
            "officeId": rng.choice(office_ids) if office_ids and rng.random() < 0.5 else None,
            "reporter": "officer" if rng.random() < 0.4 else "citizen",
            "sample": True,
        }
        events.append(event)
    events.sort(key=lambda e: str(e["at"]))
    return events


def _is_sample(event: dict[str, Any]) -> bool:
    return event.get("sample") is True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0] if __doc__ else None)
    parser.add_argument("--days", type=int, default=30, help="spread events over this many days (1-90)")
    parser.add_argument("--count", type=int, default=300, help="number of ask events (1-5000)")
    parser.add_argument("--seed", type=int, default=2026, help="random seed")
    parser.add_argument("--dir", type=Path, default=None, help="insights folder (default: runtime dir)")
    parser.add_argument("--clear", action="store_true", help="only remove sample events")
    args = parser.parse_args(argv)
    if not 1 <= args.days <= 90:
        parser.error("--days must be between 1 and 90")
    if not 1 <= args.count <= 5000:
        parser.error("--count must be between 1 and 5000")

    folder: Path = args.dir or paths.RUNTIME_DIR / "insights"
    store = InsightsStore(folder)
    removed = store.remove_where(_is_sample)
    if args.clear:
        print(f"Removed {removed} sample events from {folder}")
        return 0

    kb = LocalKnowledgeBase()
    procedure_ids = [p.id for p in kb.procedures()]
    if not procedure_ids:
        print("No approved procedures in the knowledge base; nothing to seed.", file=sys.stderr)
        return 1
    events = generate(
        days=args.days,
        count=args.count,
        now=dt.datetime.now(dt.UTC),
        procedure_ids=procedure_ids,
        office_ids=[o.id for o in kb.offices()],
        rng=random.Random(args.seed),  # noqa: S311 - synthetic demo data, not security
    )
    for event in events:
        store.append(event)
    print(f"Wrote {len(events)} sample events to {folder} (replaced {removed} older sample events)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
