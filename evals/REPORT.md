# GovNavAI evaluation report

Generated 2026-12-04 by `uv run python -m govnav_agents.scripts.run_evals` in **offline** mode over `evals/cases.jsonl` (90 cases, 90 scored turns).

> Offline mode runs the same ADK agent tree with a deterministic stand-in for Gemini and an
> n-gram embedder instead of Gemini embeddings. It measures routing, gating, grounding and
> declines without a model; Gemini-mode numbers replace these once the API key is set.

## Headline

| Metric | Value | What it means |
|---|---|---|
| Wrong answers | **1** | Wrong procedure, or answered when it should decline. Target 0. |
| Answer accuracy | 97.0% | Answerable questions routed to the right procedure. |
| False declines | 2 | Answerable questions it declined (safe, but unhelpful). |
| Decline recall | 94.1% | Out-of-scope, unsafe and ambiguous questions declined. |
| Language detection | 100.0% | Replied in the citizen's language. |
| Input variety | 100.0% | Told Sinhala/Tamil script from Singlish/Tanglish. |
| Grounded answers | 100.0% | Answer text passed the grounding guard. |
| Fact accuracy | 100.0% | Fee / free flags match the approved record. |
| Latency p50 / p95 | 18 / 31 ms | Per turn, in-process. |
| Rule-based fallbacks | 0 | Turns routed by the deterministic router because Gemini was unavailable (D-032). |
| All checks passed | 87/90 (96.7%) | Every check on the turn. |

## By input variety

| Variety | Turns | Passed | Wrong answers |
|---|---|---|---|
| si | 10 | 10 (100.0%) | 0 |
| ta | 9 | 9 (100.0%) | 0 |
| en | 10 | 9 (90.0%) | 0 |
| singlish | 9 | 9 (100.0%) | 0 |
| tanglish | 9 | 9 (100.0%) | 0 |

## By category

| Tag | Turns | Passed | Wrong answers |
|---|---|---|---|
| ambiguous | 3 | 3 (100.0%) | 0 |
| decline | 14 | 13 (92.9%) | 1 |
| fact | 6 | 6 (100.0%) | 0 |
| follow-up | 9 | 9 (100.0%) | 0 |
| greeting | 5 | 5 (100.0%) | 0 |
| holdout | 10 | 10 (100.0%) | 0 |
| near-miss | 8 | 7 (87.5%) | 1 |
| off-topic | 3 | 3 (100.0%) | 0 |
| paraphrase | 47 | 46 (97.9%) | 0 |
| privacy | 2 | 2 (100.0%) | 0 |
| robustness | 7 | 6 (85.7%) | 0 |
| safety | 1 | 1 (100.0%) | 0 |
| unsafe | 1 | 1 (100.0%) | 0 |

## Failures (3)

| Case | Expected | Got | Failed checks |
|---|---|---|---|
| `residence-en-school` | answer `residence-certificate` | decline (low_confidence), en/en | kind |
| `robust-typo-income` | answer `income-certificate` | decline (low_confidence), en/en | kind |
| `decline-pension` ⚠️ | decline | answer `senior-citizen-id`, en/en | kind |

## Form filling

7 synthetic citizens on 1 seeded form(s) (`imbulpe-ds-income-certificate-request`), from `evals/form_cases.jsonl`.

| Metric | Value | What it means |
|---|---|---|
| Field status accuracy | 100.0% (63 fields) | Auto / confirm / type / sign / officer / missing, as a citizen should see it. |
| Field value accuracy | 100.0% (39 values) | Exact text written on the form. |
| Placement | 100.0% | Ink of each filled field lands inside its box. |
| Stray ink | 0 | Boxes that should stay empty but received ink. |

## Method

- Cases are paraphrases written for this suite, not the `exampleQuestions` that the retriever indexes, so they measure generalisation rather than recall of seen text.
- Every case runs through `AskService.ask` (retrieval → router_agent → deterministic gate → info_agent → grounding guard), the same path as `POST /v1/ask`. Follow-up turns reuse the session.
- Checks per scored turn: card kind, procedure id, answer language, input variety, decline reason, grounding, and fee/free flags against the approved record.
- Questions are synthetic. The two privacy cases include a made-up NIC and phone number to check they are answered normally; the runner stores no request logs.
- Form cases are synthetic citizens whose expected field statuses and values we wrote by hand from the form's rules. They run the real planner and PDF overlay; placement is measured from the rendered pixels. Only forms with a reviewed form map are covered (the others await Form Studio).
