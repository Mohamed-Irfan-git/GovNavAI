# GovNavAI evaluation report

Generated 2026-12-04 by `uv run python -m govnav_agents.scripts.run_evals` in **gemini** mode over `evals/cases.jsonl` (90 cases, 90 scored turns).

## Headline

| Metric | Value | What it means |
|---|---|---|
| Wrong answers | **1** | Wrong procedure, or answered when it should decline. Target 0. |
| Answer accuracy | 100.0% | Answerable questions routed to the right procedure. |
| False declines | 0 | Answerable questions it declined (safe, but unhelpful). |
| Decline recall | 94.1% | Out-of-scope, unsafe and ambiguous questions declined. |
| Language detection | 100.0% | Replied in the citizen's language. |
| Input variety | 100.0% | Told Sinhala/Tamil script from Singlish/Tanglish. |
| Grounded answers | 95.7% | Answer text passed the grounding guard. |
| Fact accuracy | 100.0% | Fee / free flags match the approved record. |
| Latency p50 / p95 | 9286 / 17931 ms | Per turn, in-process. |
| Rule-based fallbacks | 3 | Turns routed by the deterministic router because Gemini was unavailable (D-032). |
| All checks passed | 86/90 (95.6%) | Every check on the turn. |

## By input variety

| Variety | Turns | Passed | Wrong answers |
|---|---|---|---|
| si | 10 | 10 (100.0%) | 0 |
| ta | 9 | 8 (88.9%) | 0 |
| en | 10 | 10 (100.0%) | 0 |
| singlish | 9 | 8 (88.9%) | 0 |
| tanglish | 9 | 8 (88.9%) | 0 |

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
| paraphrase | 47 | 44 (93.6%) | 0 |
| privacy | 2 | 2 (100.0%) | 0 |
| robustness | 7 | 7 (100.0%) | 0 |
| safety | 1 | 1 (100.0%) | 0 |
| unsafe | 1 | 1 (100.0%) | 0 |

## Failures (4)

| Case | Expected | Got | Failed checks |
|---|---|---|---|
| `birth-singlish` | answer `birth-certificate-copy` | answer `birth-certificate-copy`, si/singlish | grounded |
| `character-ta-job` | answer `character-certificate` | answer `character-certificate`, ta/ta | grounded |
| `marriage-tanglish` | answer `marriage-certificate-copy` | answer `marriage-certificate-copy`, ta/tanglish | grounded |
| `decline-pension` ⚠️ | decline | answer `senior-citizen-id`, en/en | kind |

## Form filling

6 synthetic citizens on 1 seeded form(s) (`imbulpe-ds-income-certificate-request`), from `evals/form_cases.jsonl`.

| Metric | Value | What it means |
|---|---|---|
| Field status accuracy | 100.0% (45 fields) | Auto / confirm / type / sign / officer / missing, as a citizen should see it. |
| Field value accuracy | 100.0% (22 values) | Exact text written on the form. |
| Placement | 100.0% | Ink of each filled field lands inside its box. |
| Stray ink | 0 | Boxes that should stay empty but received ink. |

## Method

- Cases are paraphrases written for this suite, not the `exampleQuestions` that the retriever indexes, so they measure generalisation rather than recall of seen text.
- Every case runs through `AskService.ask` (retrieval → router_agent → deterministic gate → info_agent → grounding guard), the same path as `POST /v1/ask`. Follow-up turns reuse the session.
- Checks per scored turn: card kind, procedure id, answer language, input variety, decline reason, grounding, and fee/free flags against the approved record.
- Questions are synthetic. The two privacy cases include a made-up NIC and phone number to check they are answered normally; the runner stores no request logs.
- Form cases are synthetic citizens whose expected field statuses and values we wrote by hand from the form's rules. They run the real planner and PDF overlay; placement is measured from the rendered pixels. Only forms with a reviewed form map are covered (the others await Form Studio).
