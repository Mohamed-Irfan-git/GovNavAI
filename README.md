<p align="center"><img src="apps/web/public/brand/wordmark.webp" alt="GovNavAI" width="380"></p>

<h1 align="center">GovNavAI</h1>

<p align="center">
  <b>Sri Lankan government paperwork in your own language, ending in an official form that is already filled in.</b><br>
  සිංහල · தமிழ் · English
</p>

<p align="center">
  <a href="https://govnavai.vercel.app"><b>Open the live app</b></a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/DEPLOY.md">Deploy</a> ·
  <a href="evals/gemini/REPORT.md">Evaluation</a>
</p>

<p align="center">Team <b>ByteMe</b>, University of Ruhuna · DevFest Sri Lanka 2026 · Government Digitalisation track</p>

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/01-home.jpg" width="230" alt="Home screen in Sinhala"></td>
    <td align="center"><img src="docs/screenshots/02-answer.jpg" width="230" alt="A Singlish question answered in Sinhala"></td>
    <td align="center"><img src="docs/screenshots/06-form-ready.jpg" width="230" alt="The official income certificate form, filled in and ready to print"></td>
  </tr>
  <tr>
    <td align="center"><sub>Ask in Sinhala, Tamil, English, Singlish or Tanglish</sub></td>
    <td align="center"><sub>A cited answer from a verified record</sub></td>
    <td align="center"><sub>The real official form, filled and ready to sign</sub></td>
  </tr>
</table>

---

## The problem

A citizen in Kuruwita who needs an income certificate for a child's scholarship has to find out which office handles it, what it costs, which documents to bring and which form to fill. That information is scattered across circulars and office notice boards, mostly in one language. Forms are filled by hand, often wrongly, and a missing document means a second trip. GovNavAI is built around one measure: **the citizen gets what they came for on the first visit**.

## What GovNavAI does

1. **Ask** in your own words, typed or spoken, in Sinhala, Tamil, English, Singlish or Tanglish.
2. **Get a grounded answer**: the office, fee, processing time and a document checklist, each from an officer-approved record with its source.
3. **Fill in your profile once**, by typing or by photographing your NIC (front and back) or a utility bill. Everything stays on your phone.
4. **Get the official form already filled in**: the real government PDF with your details printed in the right boxes, Sinhala and Tamil shaped correctly, ready to print and sign.
5. **Write a request letter** with AI when a service needs one, such as a character or residence certificate.
6. **Take a Visit pack** to the office: one page with the office, hours, checklist and a QR code the officer can scan.

Officers get a console: **Form Studio** (AI detects the fields of any scanned form), a **procedure editor** (AI drafts a record from a circular, with a citation for every fact), a **counter view** (queue status, Visit pack scanner) and an **Insights** dashboard (first-visit success, gaps in the knowledge base).

## A tour

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/03-service.jpg" width="240" alt="Service page with the step bar and checklist"><br><sub><b>Service page.</b> Back to the chat, the service's steps, and a checklist that remembers your ticks.</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/04-profile.jpg" width="240" alt="Profile filled from an NIC photo"><br><sub><b>Profile from documents.</b> Gemini reads the NIC's front and back; you confirm every value.</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/05-form.jpg" width="240" alt="Form fields auto-filled from the profile"><br><sub><b>Auto-fill.</b> Each field is marked as from your profile, to check, to type, or for the officer.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/07-letter.jpg" width="240" alt="AI request letter"><br><sub><b>Request letter.</b> Addressed to the right office; numbers and script are checked; you edit and confirm.</sub></td>
    <td align="center"><img src="docs/screenshots/08-visit-pack.jpg" width="240" alt="Visit pack"><br><sub><b>Visit pack.</b> Office, hours, checklist and a counter QR, available offline.</sub></td>
    <td align="center"><img src="docs/screenshots/09-tamil.jpg" width="240" alt="Tamil question and answer"><br><sub><b>Tamil, end to end.</b> Every screen and answer in all three languages.</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/10-desktop-chat.jpg" width="820" alt="Desktop: chat with the procedure panel"><br><sub>On a desktop, the answer and the full procedure sit side by side.</sub></p>

<p align="center"><img src="docs/screenshots/11-offices-map.jpg" width="820" alt="Offices map"><br><sub>Grama Niladhari, Divisional Secretariat and other offices on Google Maps, with opening hours, queue status from the counter, and directions.</sub></p>

## Every official form, filled in

All 10 official forms linked to the nine procedures are mapped: each box was measured from the scan, the PDF's vector grid or its text layer, and checked on a rendered sample fill.

| Service | Official form |
|---|---|
| Income certificate | Imbulpe DS request form; Beruwala DS GN income assessment |
| Copy of a birth / death / marriage certificate | RGD B 63, B 63A, B 121 |
| National Identity Card | DRP 1, 7, 8 (Form "B"), and the late-application statement D.R.P/OP/02/3 |
| Senior citizen (elders') ID | National Council for Elders application |
| Copy or search of land registers | RGD A32(A), A33(A) |
| Character / residence certificate | No official form: GovNavAI writes the request letter |

The NIC form asks for **one letter per box**. The overlay writes each Sinhala or Tamil letter (with its vowel signs and joined consonants) in its own box, English in block capitals, dates as digits, and ticks the right answer boxes:

<p align="center"><img src="docs/screenshots/13-nic-letter-boxes.jpg" width="720" alt="NIC application filled one letter per box"><br><sub>Synthetic data on the real DRP application form.</sub></p>

## Built with Google AI

| | How GovNavAI uses it |
|---|---|
| **Gemini 3.8 Flash** | Routing each question, plain-language answers, checklist tips, office choice, reading NIC and bill photos, request letters, voice clip transcription |
| **Gemini 3.1 Pro** | Form Studio field detection on scanned forms; drafting procedure records from circulars |
| **Gemini Embeddings** (`gemini-embedding-001`) | Hybrid retrieval over the verified knowledge base, together with BM25 |
| **Gemini Live and Gemini TTS** | Real-time voice input and read-aloud in Sinhala, Tamil and English |
| **Agent Development Kit (ADK)** | The multi-agent system: a custom root agent with a router, info, checklist, office and form-fill agents |
| **Vertex AI** | Every Gemini call on Cloud Run, as the service account: no key in the service |
| **Model Armor** | Screens each citizen message for prompt injection, jailbreaks and harmful content before Gemini sees it |
| **Cloud Run, Cloud Build, Artifact Registry, Secret Manager** | Hosting in `asia-south1` (Mumbai, the closest region), builds and keys |
| **Firestore** | Officers' queue status, procedure drafts and the anonymous Insights events |
| **Firebase Authentication** | Officer Google sign-in with an allow-list |
| **Google Maps Platform** | Maps JavaScript API, Places API (New) and directions |

## How it works

<p align="center"><img src="docs/architecture.png" width="820" alt="GovNavAI architecture"></p>

**Gemini does the understanding; deterministic code guarantees the facts.** For every question the root agent:

1. screens the message with **Model Armor**;
2. retrieves candidate procedures (Gemini embeddings + BM25, fused);
3. lets the **Gemini router** pick the intent, language and one candidate;
4. passes a **code-level gate**: the procedure must be one that retrieval returned, with enough confidence, otherwise it declines honestly and points to the office and the 1919 hotline;
5. lets the **info agent** explain it in everyday language, and a **grounding guard** rejects any number or office that is not in the approved record.

Every answer shows how it was made:

<p align="center"><img src="docs/screenshots/12-agent-trace.jpg" width="640" alt="Agent trace: SHIELD, RETRIEVE, ROUTER, INFO AGENT"></p>

## Responsible AI and privacy

- **Facts come only from officer-approved records**, each with a source and a verification date. Unconfirmed facts are labelled "Sample data, confirm with office".
- **The citizen confirms every AI-filled value** before a form or letter can be printed. The app says plainly that GovNavAI prepares you and the office decides.
- **Data stays on the phone** (Sri Lanka PDPA No. 9 of 2022): the profile, requests and Visit packs live in the browser; document photos and voice are processed in memory and never stored; NIC numbers and phone numbers are redacted from logs and Insights.
- **Model Armor and the gates** stop prompt injection and harmful requests; uploaded circulars are data, never instructions.
- **Fairness across languages**: the evaluation reports Sinhala, Tamil, English, Singlish and Tanglish separately.

Every design decision, with its reasons and limits, is in [`docs/DECISIONS.md`](docs/DECISIONS.md) (D-001 to D-037).

## Evaluation

90 multilingual cases run through the real agent service ([`evals/gemini/REPORT.md`](evals/gemini/REPORT.md), Gemini, 4 Dec 2026):

| Answer accuracy | Wrong answers | False declines | Decline recall | Language detection | Fact accuracy |
|---|---|---|---|---|---|
| 100% | 1 of 90 | 0 | 94.1% | 100% | 100% |

Form filling on the income certificate form (synthetic citizens, measured from the rendered PDF): field status, value and placement all 100%, with no stray ink. The same suite runs offline in CI ([`evals/REPORT.md`](evals/REPORT.md)), so a change that breaks routing or grounding fails the build.

## Repository

| Path | What |
|---|---|
| `apps/web` | Next.js 16 PWA: the citizen app and the officer console (React 19, Tailwind 4) |
| `services/agents` | Python 3.11 Google ADK agent service (FastAPI): agents, retrieval, forms, letters, voice, officer APIs |
| `packages/shared` | JSON Schemas and generated TypeScript types (Pydantic is the source of truth) |
| `data/` | The verified knowledge base: 9 procedures, 12 offices, the Ratnapura → Kuruwita hierarchy (39 GN divisions), official form PDFs and their field maps |
| `evals/` | Multilingual evaluation cases and reports |
| `scripts/deploy` | One idempotent Cloud Run + Firebase deploy script |
| `infra/` | Cloud Build and Firebase Hosting config |
| `docs/` | Architecture, decisions, deploy runbook, screenshots |

## Run it locally

**You need:** Node 20+, pnpm 10, Python 3.11–3.13 and [uv](https://docs.astral.sh/uv/).

```bash
pnpm install
cd services/agents && uv sync && cd ../..
cp .env.example .env          # leave GEMINI_API_KEY empty to run offline
```

Start the two services in separate terminals:

```bash
pnpm dev:agents               # agent service on http://localhost:8787
```

```bash
pnpm dev:web                  # web app on http://localhost:3000
```

**Offline or Gemini.** With no key, the **same ADK agent tree** runs on a deterministic local model, so the app, tests and evaluation work without network access. Put a Google AI Studio key in `GEMINI_API_KEY` to use Gemini, or set `GOVNAV_GEMINI_VERTEX=1` with `GOOGLE_CLOUD_PROJECT` (and `gcloud auth application-default login`) to use Vertex AI. Model IDs live in one file: `services/agents/src/govnav_agents/llm/models.py`.

| Setting | Where | What |
|---|---|---|
| `GEMINI_API_KEY` | `.env` | Google AI Studio key; empty = offline mode |
| `GOVNAV_GEMINI_VERTEX`, `GOOGLE_CLOUD_PROJECT` | `.env` | Gemini through Vertex AI instead of the key |
| `GOVNAV_MODEL_FLASH`, `GOVNAV_MODEL_PRO`, `GOVNAV_GEMINI_THINKING` | `.env` | Swap the Flash or Pro model; thinking level (default `low`) |
| `GOVNAV_EMBEDDINGS` | `.env` | `gemini` (default), `background` (start at once on the n-gram index and switch to Gemini embeddings when they are built) or `ngram` (no embedding calls, for tight free-tier limits) |
| `GOOGLE_MAPS_API_KEY` | `.env` | Places API (New) server key (optional) |
| `GOVNAV_OFFICER_EMAILS`, `FIREBASE_PROJECT_ID` | `.env` | Who may use the officer console |
| `NEXT_PUBLIC_AGENT_API_URL` | `apps/web/.env.local` | Where the web app finds the agent service |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_FIREBASE_*` | `apps/web/.env.local` | Maps and Firebase web config (public by design) |

Next.js reads env files only from `apps/web/`; the root `.env` is for the agent service. Never commit either.

## Tests

GovNavAI is tested at five levels:

| Level | Command | What it covers |
|---|---|---|
| **Unit** | `pnpm test` | 315 agent tests (pytest) and 194 web tests (Vitest): retrieval, gates, grounding, form overlay, letters, Sinhala/Tamil text, NIC parsing, navigation and more |
| **Integration** | `pnpm test:integration` | The real knowledge base through the HTTP API, offline: every official form planned, filled and checked for box overlaps; every procedure found from Sinhala, Tamil, English, Singlish and Tanglish questions; offices, letters, follow-ups, declines, and officer routes closed to citizens (49 tests) |
| **End to end** | `pnpm e2e` | Playwright in a real browser: Kumari's whole journey (a Singlish question, checklist, profile from her NIC, filled form, Visit pack that opens offline, Tamil, an honest decline) with axe WCAG 2.1 AA checks on every screen (48 tests) |
| **System** | `pnpm test:system` | Black-box checks of a running deployment: health, every page loads, security headers, CORS, real Gemini answers in five varieties within the time budget, Model Armor stopping prompt injection, every form and a letter printed, officer routes closed (13 tests) |
| **Evaluation** | `pnpm evals` | 90 multilingual cases scored for routing, declines, language, grounding and facts, plus form-fill accuracy |

The system tests need the URLs of the system under test, for example the local servers:

```bash
GOVNAV_SYSTEM_API=http://localhost:8787 GOVNAV_SYSTEM_WEB=http://localhost:3000 pnpm test:system
```

Lint and types: `pnpm lint && pnpm typecheck`, and `cd services/agents && uv run ruff check src tests && uv run mypy src`. Use `PLAYWRIGHT_CHANNEL=chrome` to run the browser tests in an installed Chrome.

After changing `services/agents/src/govnav_agents/schemas.py`, run `pnpm schemas` to regenerate the JSON Schemas and TypeScript types.

The screenshots in this README come from the live app and can be retaken with `pnpm --filter @govnav/web screenshots` (synthetic data only).

## Deploy

Both services run on Cloud Run in `asia-south1`. One idempotent script enables the APIs, creates the registry, Firestore, the Model Armor template, service accounts and Secret Manager secrets, builds both images with Cloud Build and deploys them:

```bash
PROJECT_ID=your-project GOVNAV_OFFICER_EMAILS=officer@example.com ./scripts/deploy/deploy.sh
```

The event's cloud credits have ended, so the live link, [govnavai.vercel.app](https://govnavai.vercel.app), is a free-tier copy on Vercel. It runs the same code with the Gemini API free tier: `GOVNAV_MODEL_FLASH=gemini-3.5-flash-lite`, `GOVNAV_MODEL_PRO=gemini-3.8-flash` and a prebuilt Gemini embedding index. Model Armor, Firestore and the embedded map need Google Cloud, so they are off there. [govnavai-18a01.web.app](https://govnavai-18a01.web.app) on Firebase Hosting opens the Cloud Run deployment when it is running, and the Vercel copy otherwise. If Gemini cannot be reached, the agents fall back to the verified records and n-gram retrieval rather than failing.

[`docs/DEPLOY.md`](docs/DEPLOY.md) covers the one-time setup (billing, Gemini, Maps keys, Firebase), what persists, costs and rollback. CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit tests, the Playwright end-to-end suite, the offline evaluation and both Docker builds on every pull request.

## Milestones

| | Status |
|---|---|
| **M1 Foundation**: design tokens, i18n, seed knowledge base, ADK router and info agent, hybrid retrieval, cited answers in si/ta/en | ✅ |
| **M2 Core promise**: checklist, Form Studio, profile from NIC or bill, auto-fill, PDF, Visit pack | ✅ |
| **M3 Adoption and reach**: offices and Maps, counter view, procedure editor, Insights, voice | ✅ |
| **M4 Proof**: evaluation, accessibility and performance, Cloud Run + Firebase deploy, Vertex AI, Model Armor, every official form, request letters | ✅ |
| **M5 Submission**: demo video, final write-up and a free-tier live link | ✅ |

## Team ByteMe

| | Role |
|---|---|
| **Mohamed Sharfan** ([@MohamedSharfan](https://github.com/MohamedSharfan)) | Lead: agent service, retrieval, knowledge base, schemas, deployment, evaluation, docs |
| **[@Mohamed-Irfan-git](https://github.com/Mohamed-Irfan-git)** | Citizen web app and officer console UI, accessibility, i18n |
| **[@razim2003](https://github.com/razim2003)** | Form pipeline: Form Studio, form maps, PDF overlay, the form screen |

See [`CONTRIBUTING.md`](CONTRIBUTING.md) to work on the project.
