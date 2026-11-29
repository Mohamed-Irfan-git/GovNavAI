# GovNavAI architecture

GovNavAI takes a Sri Lankan citizen from "what do I need?" to an official form, filled in and ready to sign. It answers in Sinhala, Tamil and English, and the answers come from verified records. This page shows how the parts fit together. The reasons behind each choice are in [DECISIONS.md](DECISIONS.md), and how to run it on Google Cloud is in [DEPLOY.md](DEPLOY.md).

## The big picture

```mermaid
flowchart LR
  subgraph Citizen["Citizen (phone browser, installable PWA)"]
    WEB["Next.js web app<br/>Ask · Checklist · Profile · Form · Visit pack<br/>si / ta / en"]
    DEVICE[("On this device only<br/>profile, requests, visit packs")]
    WEB --- DEVICE
  end

  subgraph Officer["Officer console (same web app, Google sign-in)"]
    OFF["Counter view (QR) · Form Studio<br/>Procedure editor · Insights · Queue status"]
  end

  subgraph Run["Cloud Run: ADK agent service (FastAPI)"]
    ROOT["govnav_root (custom ADK agent)"]
    RET["Hybrid retrieval<br/>dense + BM25, anchors"]
    GATE{"Deterministic gate<br/>confidence · anchors · grounding"}
    ROUTER["router_agent"]
    INFO["info_agent"]
    CHK["checklist_agent"]
    OFA["office_agent"]
    FORM["form_fill_agent<br/>+ PyMuPDF overlay (Noto Sinhala/Tamil)"]
    EDIT["Procedure drafting<br/>citation check"]
    VOICE["Voice: Live tokens,<br/>clip transcription, TTS"]
    ROOT --> RET --> ROUTER --> GATE
    GATE -->|answer| INFO
    GATE -->|answer| CHK
    GATE -->|answer| OFA
    GATE -->|decline| DECL["Honest decline + hotline"]
  end

  subgraph Google["Google AI and Cloud"]
    GEM["Gemini Flash / Pro"]
    EMB["Gemini Embeddings"]
    LIVE["Gemini Live API + Gemini TTS"]
    FS[("Firestore<br/>verified records")]
    GCS[("Cloud Storage<br/>official form PDFs")]
    MAPS["Maps JS · Places (New) · Directions"]
    AUTH["Firebase Auth · App Check"]
  end

  WEB -->|"/v1/ask, /v1/forms, /v1/offices"| ROOT
  WEB -->|fill| FORM
  WEB -->|voice| VOICE
  OFF -->|"/v1/officer/*"| EDIT
  OFF -->|Form Studio| FORM
  ROUTER & INFO & CHK & OFA & FORM & EDIT -.-> GEM
  RET -.-> EMB
  VOICE -.-> LIVE
  WEB -.->|"live audio, single-use token"| LIVE
  RET & GATE -.->|records| FS
  FORM -.-> GCS
  WEB -.-> MAPS
  OFF -.-> AUTH
```

The dotted lines are calls to Google services. In **offline mode** (no Gemini key yet), the same ADK agent tree runs on a deterministic local model, `OfflineLlm`, with an n-gram embedder and local JSON records. The app works end to end without a key, and the tests and evals run the real agent code (D-008).

## Who decides what

| Gemini decides | Deterministic code guarantees |
|---|---|
| Intent, reply language, input variety (Singlish/Tanglish) | Which procedures may be answered: the retrieval threshold, anchors and margins (D-006, D-030) |
| Plain-language wording of the answer | Every fee, time, office, document and form number, copied from the approved record |
| Form field detection and mapping (Form Studio) | NIC parsing, dates in `YYYY.MM.DD`, phone validation, PDF text placement |
| Transliteration and "purpose of request" wording | The grounding guard: any number or office in a reply that is not in the record replaces the reply with a template (D-007) |
| Procedure drafts from circulars | Citation check: a drafted fact without a matching quote in the source is dropped (D-029) |

## One question, step by step

1. **Retrieve.** The question is embedded and scored against every procedure's names, synonyms and example questions in five input varieties, using dense similarity plus BM25. The retriever also marks which procedures the message *names* through a distinctive word, and which content words no record uses (D-030).
2. **Route.** `router_agent` (Gemini Flash, structured output) picks the intent, the reply language and one candidate. It never picks anything outside the candidates.
3. **Gate.** Code decides whether to answer or decline. It looks at retrieval confidence, anchors, the margin over the runner-up, and whether the message is a follow-up. A generic message ("how much does it cost?") cannot switch to another procedure, and an unknown service ("passport") cannot be treated as a follow-up.
4. **Answer.** `info_agent` writes 2–4 plain sentences from the record's facts only. `checklist_agent` may only add tips that pass `facts.check_tip`. `office_agent` chooses from `find_offices` results. The card always carries the record's checklist, office chips and source chip.
5. **Guard.** The grounding check compares the reply with the record. On any mismatch the citizen gets the template reply instead.

The citizen's opt-in location and any personal data stay out of prompts, logs and stored session events (D-024, D-027).

## The form pipeline

```mermaid
flowchart LR
  PDF["Official form PDF<br/>(DS / RGD / DRP site,<br/>or a faithful recreation)"] --> STUDIO["Form Studio<br/>Gemini Pro detects fields"]
  STUDIO --> REVIEW["Officer reviews<br/>form_map.json"]
  REVIEW --> MAP[("Reviewed form map<br/>boxes · types · profile keys")]
  PROFILE["Citizen profile<br/>(NIC photo / bill → Gemini Flash,<br/>checked by validators)"] --> FILL
  MAP --> FILL["form_fill_agent<br/>auto · confirm · input · officer"]
  FILL --> OVERLAY["PyMuPDF overlay<br/>HarfBuzz shaping, Noto Sans Sinhala/Tamil"]
  OVERLAY --> PREVIEW["Preview (PDF.js) → download → Visit pack QR"]
```

## Code map

| Path | What it holds |
|---|---|
| `apps/web` | Next.js 16 app router, React 19, Tailwind 4. Citizen pages (`ask`, `procedures`, `forms`, `profile`, `requests`, `visit-pack`, `offices`) and the officer console (`officer/*`). i18n in `src/i18n` (en/si/ta, with a key-parity test). |
| `services/agents/src/govnav_agents/agents` | `govnav_root`, the router, info, checklist and office agents, the gate, the grounding guard and the offline handlers. |
| `services/agents/src/govnav_agents/retrieval` | Script-aware tokenizer, embedders, the hybrid retriever and anchors. |
| `services/agents/src/govnav_agents/forms` | Form maps, `form_fill_agent`, the PDF overlay and fonts. |
| `services/agents/src/govnav_agents/{offices,editor,insights,voice,profile}` | One package per feature, each with its own router and `setup()` hook (D-022). |
| `services/agents/src/govnav_agents/sl` | Sri Lankan helpers: NIC parser, dates, phone numbers, language detection, PII redaction. |
| `packages/shared` | JSON Schemas exported from the Pydantic models, plus generated TypeScript types (D-005). |
| `data/` | Verified seed records: 9 procedures, 12 offices, form PDFs and maps, the Ratnapura geography, national facts. |
| `evals/` | The trilingual evaluation suite and `REPORT.md`. |

## Where things are stored

| Data | Where | Kept for |
|---|---|---|
| Procedure, office and form records | `data/` (or Firestore), approved by an officer | Until replaced by a newer approved version |
| Citizen profile, requests, Visit packs | The citizen's browser only | Until the citizen clears them |
| Ask sessions | Agent service memory | The life of the instance |
| Queue status, drafts, insights events | Runtime directory (moves to Firestore on deploy) | Busy status until Sri Lanka midnight; insights events without personal identifiers |
| Voice audio | Never stored: clips stay in memory for one request, and live audio goes straight to Google | — |
