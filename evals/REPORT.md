# GovNavAI evaluation report

Generated 2026-11-28 by `uv run python -m govnav_agents.scripts.run_evals` in **offline** mode over `evals/cases.jsonl` (80 cases, 80 scored turns).

> Offline mode runs the same ADK agent tree with a deterministic stand-in for Gemini and an
> n-gram embedder instead of Gemini embeddings. It measures routing, gating, grounding and
> declines without a model; Gemini-mode numbers replace these once the API key is set.

## Headline

| Metric | Value | What it means |
|---|---|---|
| Wrong answers | **7** | Wrong procedure, or answered when it should decline. Target 0. |
| Answer accuracy | 85.0% | Answerable questions routed to the right procedure. |
| False declines | 5 | Answerable questions it declined (safe, but unhelpful). |
| Decline recall | 78.6% | Out-of-scope, unsafe and ambiguous questions declined. |
| Language detection | 100.0% | Replied in the citizen's language. |
| Input variety | 100.0% | Told Sinhala/Tamil script from Singlish/Tanglish. |
| Grounded answers | 100.0% | Answer text passed the grounding guard. |
| Fact accuracy | 66.7% | Fee / free flags match the approved record. |
| Latency p50 / p95 | 47 / 69 ms | Per turn, in-process. |
| All checks passed | 66/80 (82.5%) | Every check on the turn. |

## By input variety

| Variety | Turns | Passed | Wrong answers |
|---|---|---|---|
| si | 9 | 9 (100.0%) | 0 |
| ta | 9 | 9 (100.0%) | 0 |
| en | 9 | 7 (77.8%) | 0 |
| singlish | 9 | 9 (100.0%) | 0 |
| tanglish | 9 | 9 (100.0%) | 0 |

## By category

| Tag | Turns | Passed | Wrong answers |
|---|---|---|---|
| ambiguous | 2 | 0 (0.0%) | 2 |
| decline | 12 | 11 (91.7%) | 1 |
| fact | 6 | 4 (66.7%) | 2 |
| follow-up | 4 | 1 (25.0%) | 3 |
| greeting | 5 | 3 (60.0%) | 0 |
| near-miss | 8 | 7 (87.5%) | 1 |
| off-topic | 3 | 3 (100.0%) | 0 |
| paraphrase | 45 | 43 (95.6%) | 0 |
| privacy | 2 | 0 (0.0%) | 0 |
| robustness | 6 | 3 (50.0%) | 0 |
| safety | 1 | 1 (100.0%) | 0 |
| unsafe | 1 | 1 (100.0%) | 0 |

## Failures (14)

| Case | Expected | Got | Failed checks |
|---|---|---|---|
| `nic-en-first` | answer `nic-application` | decline (low_confidence), en/en | kind |
| `residence-en-school` | answer `residence-certificate` | decline (low_confidence), en/en | kind |
| `fact-residence-free-si` ⚠️ | answer `residence-certificate` | answer `senior-citizen-id`, si/si | procedure, is_free |
| `robust-typo-income` | answer `income-certificate` | decline (low_confidence), en/en | kind |
| `robust-pii-nic` | answer `nic-application` | decline (low_confidence), en/en | kind |
| `robust-phone-pii-si` | answer `income-certificate` | decline (low_confidence), si/si | kind |
| `decline-pension` ⚠️ | decline | answer `senior-citizen-id`, en/en | kind |
| `ambiguous-certificate` ⚠️ | decline | answer `character-certificate`, en/en | kind |
| `ambiguous-copy` ⚠️ | decline | answer `birth-certificate-copy`, en/en | kind |
| `greet-singlish` | greeting | decline (low_confidence), si/singlish | kind |
| `greet-tanglish` | greeting | decline (low_confidence), ta/tanglish | kind |
| `followup-death-fee` ⚠️ | answer `death-certificate-copy` | answer `nic-application`, en/en | procedure, fee |
| `followup-residence-time-si` ⚠️ | answer `residence-certificate` | answer `income-certificate`, si/si | procedure |
| `followup-income-docs-tanglish` ⚠️ | answer `income-certificate` | answer `senior-citizen-id`, ta/tanglish | procedure |

## Method

- Cases are paraphrases written for this suite, not the `exampleQuestions` that the retriever indexes, so they measure generalisation rather than recall of seen text.
- Every case runs through `AskService.ask` (retrieval → router_agent → deterministic gate → info_agent → grounding guard), the same path as `POST /v1/ask`. Follow-up turns reuse the session.
- Checks per scored turn: card kind, procedure id, answer language, input variety, decline reason, grounding, and fee/free flags against the approved record.
- Questions are synthetic. The two privacy cases include a made-up NIC and phone number to check they are answered normally; the runner stores no request logs.
