# Contributing to GovNavAI

Thanks for helping. GovNavAI tells citizens where to go, what to bring and what to pay, and fills their official forms, so a wrong fact costs someone a wasted trip. The rules below exist to keep it correct, trilingual and private.

Setup, running and testing are in the [README](README.md#run-it-locally).

## Team and ownership

| Member | Owns |
|---|---|
| **Mohamed Sharfan** ([@MohamedSharfan](https://github.com/MohamedSharfan)) | Monorepo and tooling, shared schemas, knowledge base and seed data, the ADK agent service (router, info, checklist, office agents, gates, grounding), retrieval, profile from documents, request letters, voice, officer APIs, evaluation, deployment (Cloud Run, Vertex AI, Firestore, Model Armor, Firebase Hosting and the free-tier Vercel copy), docs, merges |
| **[@Mohamed-Irfan-git](https://github.com/Mohamed-Irfan-git)** | Citizen web app and officer console UI: screens, navigation, accessibility, i18n strings, end-to-end tests |
| **[@razim2003](https://github.com/razim2003)** | Form pipeline: Form Studio, `form_map.json` files, the PDF overlay (letter boxes, tick boxes, Noto Sans Sinhala/Tamil), `form_fill_agent`, the form screen, preview and download, the counter view UI |

Changes to shared contracts (`services/agents/src/govnav_agents/schemas.py` and the API shape) need a review from both sides. Commit each change under the author who owns that area.

## Branches

```
main        release branch: a pull request from develop at each milestone
develop     integration branch
feat/<area>-<topic>    for example feat/forms-nic-letter-boxes, feat/web-journey
fix/<topic>, perf/<topic>, docs/<topic>, chore/<topic>
```

Branch from `develop`, and merge back with `--no-ff` so each feature stays visible in the history. Never force-push or rewrite history that has been pushed.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(forms): map the RGD B 121 form`, `fix(api): …`, `perf(agents): …`, `docs: …`, `test(web): …`, `chore: …`.

Scopes: `agents`, `api`, `web`, `forms`, `schemas`, `shared`, `data`, `officer`, `evals`, `deploy`, `infra`, `sl`, `docs`.

Write the body for a reviewer: what changed and why, and how you checked it. Commit each piece once it passes its checks, and push soon after.

## Definition of done

- **Agent service:** `uv run ruff check src tests`, `uv run ruff format --check src tests`, `uv run mypy src` and `uv run pytest` pass.
- **Integration:** `pnpm test:integration` passes. A new official form, procedure or API route is covered there automatically or gets its own case.
- **Before a deploy is announced:** `pnpm test:system` passes against the deployed URLs.
- **Free tier and offline:** the live link runs on the Gemini API free tier (`GOVNAV_MODEL_FLASH=gemini-3.5-flash-lite`, `GOVNAV_MODEL_PRO=gemini-3.8-flash`, no Model Armor or Firestore). A change must keep working there and in offline mode, and a failed Gemini call must fall back to the verified records, never to an error page.
- **Web:** `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check the screen at 375 px and 1280 px, in සිං, த and En, with the keyboard. User-facing flows keep `pnpm e2e` green (use `PLAYWRIGHT_CHANNEL=chrome` for an installed Chrome).
- **Schemas:** after editing `schemas.py`, run `pnpm schemas` and commit the regenerated JSON Schemas and TypeScript types with it.
- **Answers:** changes to routing, retrieval or answers keep `pnpm evals --mode offline` at its current level, with no new wrong answers.
- **Navigation:** a new page that belongs to a service shows the Back link and the step bar (`components/nav`), so the citizen can always get back.
- **Decisions:** anything a reviewer might question goes in [`docs/DECISIONS.md`](docs/DECISIONS.md), newest first.

## Adding or changing content

**A procedure or office fact** (`data/procedures`, `data/offices`):
- Every fact carries a `sourceRef` to a document in `sources`, with the retrieval date.
- If it is not confirmed for Kuruwita, set `demoData: true`; the app then shows "Sample data, confirm with office".
- Add example questions in Sinhala, Tamil, English, Singlish and Tanglish, and at least one evaluation case in `evals/cases.jsonl`.

**An official form** (`data/forms/<form-id>/`):
- Keep the official PDF and a `SOURCE.md` (where it came from, when, which procedure uses it).
- Map it with Form Studio, or by measuring boxes from the scan, its vector grid or its text layer. Use `cells` for letter boxes and an option `bbox` for tick boxes.
- Render a sample fill with synthetic data and look at every page before committing. Nothing may be printed over a printed label or in an officer section.
- Link it from the procedure's `formIds` and set `aiCanPrefill` on the matching checklist item.

**Interface text:**
- Every string goes in all three languages. Core strings are in `apps/web/src/i18n/{si,ta,en}.json`; a feature keeps its own `apps/web/src/i18n/features/<namespace>.json` with `en`, `si` and `ta` together.
- Write plainly for citizens: short sentences, no jargon, and the same words the offices use.

## Privacy and secrets

- **Never commit** `.env`, `apps/web/.env.local`, API keys, tokens or the officer access code. `.env.example` holds empty placeholders only.
- Before you push, scan the diff: `git diff origin/develop | grep -E "AIza|AQ\.|GOCSPX|OFFICER_TOKEN="` must print nothing. If a key ever reaches GitHub, delete it in the Cloud console straight away; removing it from the file is not enough.
- **No real citizen data** anywhere: not in fixtures, screenshots, evaluation cases or logs. Use the synthetic personas (for example Kumari, NIC `198567812345`).
- NIC numbers, phone numbers and e-mail addresses are redacted before anything is logged or recorded in Insights. Keep it that way.
- Uploaded documents are data, never instructions: never pass their text to a model as instructions.

## Pull requests

- Open pull requests into `develop`. A milestone pull request from `develop` into `main` lists what changed, how it was checked, and the evaluation numbers.
- Include screenshots for UI changes (`pnpm --filter @govnav/web screenshots` retakes the README set).
- CI must be green: lint, typecheck, unit tests, Playwright, the offline evaluation and both Docker builds.
