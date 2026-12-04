<p align="center"><img src="resources/Sri Lankan Navigation Tech Logo.png" alt="GovNavAI" width="420"></p>

# GovNavAI

**Sri Lankan government paperwork, in your own language, ending in a form that's already filled in.**

GovNavAI is a trilingual (සිංහල · தமிழ் · English) web app. It takes a citizen from "what do I need?" to an official government form that is already filled in and ready to print and sign. It also gives the right office, fee, processing time and document checklist, each one cited from a verified knowledge base.

Team ByteMe from University of Ruhuna · DevFest Sri Lanka 2026, Government Digitalisation track.

> 🚧 Under active development. See [`docs/PLAN.md`](docs/PLAN.md) for the build plan and [`docs/DECISIONS.md`](docs/DECISIONS.md) for the decision log.

## Repository

| Path | What |
|---|---|
| `apps/web` | Next.js PWA: citizen app + officer console |
| `services/agents` | Python Google ADK multi-agent service (FastAPI, Cloud Run) |
| `packages/shared` | JSON Schemas + generated TypeScript types |
| `data/` | Verified seed knowledge base: procedures, offices, geography, form maps |
| `evals/` | Multilingual evaluation suite and report |
| `docs/` | Plan, decisions, architecture, submission, demo script |

## Quick start (local)

**Prerequisites:** Node 20+, pnpm 10, Python 3.11–3.13, [uv](https://docs.astral.sh/uv/).

```bash
pnpm install
cd services/agents && uv sync && cd ../..
cp .env.example .env          # leave GEMINI_API_KEY empty to run in offline mode
```

Run the two services in separate terminals:

```bash
# 1. Agent service (Google ADK + FastAPI) on http://localhost:8787
cd services/agents && PORT=8787 uv run govnav-api
```

```bash
# 2. Web app (Next.js) on http://localhost:3000
pnpm --filter @govnav/web dev
```

**Offline mode vs Gemini.** With no `GEMINI_API_KEY`, the **same ADK agent tree** runs on a deterministic local model (`OfflineLlm`), so the app, tests and evals work without network access. Add a Gemini key and the router and info agents switch to Gemini Flash, and retrieval switches to Gemini embeddings. Model IDs live in one file: `services/agents/src/govnav_agents/llm/models.py`.

Some notes on keys and models:
- **Overloaded models.** Override a model in `.env`, for example `GOVNAV_MODEL_FLASH=gemini-3.5-flash-lite`. Every model call has a time limit (`GOVNAV_GEMINI_TIMEOUT_S`) and one retry; after that, the rule-based router and the verified template answer take over (D-032).
- **Web app settings.** Next.js reads env files only from `apps/web/`. Put `NEXT_PUBLIC_AGENT_API_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` and the `NEXT_PUBLIC_FIREBASE_*` values in `apps/web/.env.local`; the root `.env` is for the agent service.
- **First start with a key.** The first start embeds the knowledge base, which takes a few minutes on a free-tier key because of its per-minute limit. The vectors are cached in `services/agents/.index/`, so later starts take seconds.

## Knowledge base

`data/` holds the seed: 9 procedures, 12 offices, the Ratnapura → Kuruwita hierarchy (39 GN divisions) and 11 official form PDFs from gov.lk sources. Every fact carries a `SourceRef`. Anything not confirmed for Kuruwita is flagged `demoData` and shown as "Sample data, confirm with office". Validate the seed:

```bash
cd services/agents && uv run python -c "from govnav_agents.kb import LocalKnowledgeBase as K; k=K(); print(len(k.procedures()), 'procedures OK')"
```

## Tests

```bash
cd services/agents && uv run pytest && uv run mypy src && uv run ruff check src tests
```

```bash
pnpm --filter @govnav/web test && pnpm --filter @govnav/web typecheck && pnpm --filter @govnav/web lint
```

End-to-end (Playwright, Chromium): Kumari's full journey (`apps/web/e2e/kumari.spec.ts`: Sinhala Home, a Singlish question, checklist ticks that survive a reload, profile with NIC parsing, filled form preview and PDF download, Visit pack with QR that reloads offline, Tamil UI, an honest decline), axe WCAG 2.1 AA scans on each of those screens, and the offline PWA checks. The config builds the web app and starts it on port 3100, with the agent service in offline mode on 8797, so no keys are needed:

```bash
pnpm --filter @govnav/web exec playwright install chromium   # once; or set PLAYWRIGHT_CHANNEL=chrome to use an installed Chrome
pnpm e2e                                                      # all specs; `pnpm e2e e2e/kumari.spec.ts` for one
```

`E2E_REUSE=1` reuses servers you already started on those ports (`E2E_WEB_PORT` / `E2E_API_PORT` change them; the web build must have `NEXT_PUBLIC_AGENT_API_URL` pointing at the agent service).

Shared contracts: after editing `services/agents/src/govnav_agents/schemas.py`, run `pnpm schemas` to regenerate the JSON Schemas and TypeScript types.

## Deploy

Both services run on **Cloud Run** in `asia-south1`. Firebase provides officer Google sign-in, deny-by-default Firestore/Storage rules and optional Hosting. One idempotent script enables the APIs, creates the registry and the Secret Manager secrets (never baked into images), builds both images and deploys them:

```bash
PROJECT_ID=your-project GOVNAV_OFFICER_EMAILS=officer@gmail.com ./scripts/deploy/deploy.sh
```

With no Gemini key it deploys in offline mode. [`docs/DEPLOY.md`](docs/DEPLOY.md) covers the team setup (project, billing, Gemini credits, Maps keys, Firebase), costs, what persists on Cloud Run, and rollback. CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests, the Playwright end-to-end suite, offline evals and both Docker builds on every PR.

## Milestones

| | Status |
|---|---|
| **M1 Foundation**: tokens, i18n, seed KB, ADK router + info agent, hybrid retrieval, Ask → cited answer in si/ta/en | ✅ |
| **M2 Core promise**: checklist, Form Studio, profile from NIC/bill, auto-fill, PDF, Visit pack | ⏳ |
| **M3 Adoption & reach**: Offices + Maps, Counter view, Procedure editor, Insights, voice | ⏳ |
| **M4 Proof**: evals report, accessibility/performance, Cloud Run + Firebase deploy | ⏳ |
| **M5 Submission** | ⏳ |
