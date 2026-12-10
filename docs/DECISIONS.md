# Decision log

The brief says: when something is unclear, choose the option that helps a Sri Lankan citizen most and write it down here. Newest first.

---

### D-037 · Low thinking and regional embeddings: answers in seconds, not 20 s (2026-12-04)
The first Vertex AI deploy answered in 13–21 s, and one router call hit its 12 s limit and fell back to the rule-based router. Gemini 3.8 Flash thinks before answering by default (4–6.5 s for a two-sentence reply); with `thinking_level=low` it answers in about 2 s with the same grounded result, so the agents, request letters and voice transcription use low thinking (`GOVNAV_GEMINI_THINKING`, empty = model default). NIC photo reading and Form Studio keep full thinking, because accuracy matters more there. Transcription had asked for `MINIMAL`, which Flash rejects with a 400 (only Flash-Lite accepts it), so recorded voice clips would have failed in production; it now uses the lowest level each model accepts. The newest generative models are served only from Vertex AI `global`, but embeddings are regional: `asia-south1`, next to Cloud Run, returns identical vectors in ~0.4 s instead of ~1.8 s (`GOVNAV_VERTEX_EMBEDDING_LOCATION`).

### D-036 · Model Armor screens every citizen message before Gemini (2026-12-04)
A public, anonymous chat box that feeds Gemini invites prompt injection ("ignore your instructions…") and harmful requests. Google Cloud Model Armor now checks each `/v1/ask` message, and the purpose of each AI request letter, against template `govnav-citizen-input` in `asia-south1`: prompt injection and jailbreak, hate speech, harassment, sexually explicit and dangerous content, at medium confidence and above. A flagged message never reaches the agents: the citizen gets a polite decline in their language with the 1919 hotline (`reason: unsafe`, no text kept in Insights), and a flagged letter request falls back to the template letter. The step shows as `SHIELD` in the answer's trace. Sensitive-data filters are off on purpose, because citizens legitimately type NIC numbers and addresses; the malicious-URL filter is not offered in `asia-south1`. The screen fails open on a timeout or outage, because the agents are grounded anyway and an outage must not lock citizens out. On 4 Dec 2026 it passed all 8 real citizen questions we tried (English, Sinhala, Tamil, Singlish; including a death, a court case and a lost NIC) and caught all 3 attacks, adding about 0.5 s.

### D-035 · Runtime state moves to Firestore on Cloud Run (2026-12-04)
Queue status set at the counter, procedure drafts awaiting approval and the anonymous insights events used to live in files inside the Cloud Run instance, so a restart, scale-to-zero or new revision erased them, and the Insights dashboard (the first-visit success measure) started from nothing after every deploy. With `GOVNAV_RUNTIME_BACKEND=firestore` (the deploy default) they are kept in Firestore collections `runtime_queue`, `runtime_drafts` and `runtime_insights_events`, in `asia-south1` next to Cloud Run, written by the agent service account only. The interfaces are unchanged, local development keeps the files, and tests use an in-memory stand-in. Still per instance: the uploaded circulars behind drafts and Form Studio publishes, so `--max-instances` stays 1. This replaces the plan in D-022.

### D-034 · Gemini through Vertex AI on Cloud Run; the API key only for Live voice (2026-12-04)
On the event project (`gdp-event-fjjj33`), a Google AI Studio key stayed on the Gemini API free tier even with billing on: Pro answered "limit 0" and Flash shares a small daily quota. Vertex AI on the same project serves Flash, Pro, embeddings and TTS, billed to the project's credits, with no key at all: the Cloud Run service account has `roles/aiplatform.user`. `llm.access.GeminiAccess` is now the one place that decides where a Gemini call goes (`GOVNAV_GEMINI_VERTEX=1` + `GOOGLE_CLOUD_PROJECT`, location `global`, because the newest models are not served from `asia-south1`). ADK's agents, the embedder, NIC reading, letters, Form Studio, the procedure editor, transcription and read-aloud all use it. Gemini Live ephemeral tokens exist only on the Gemini API, so the key is kept for streaming voice; without a key the app transcribes recorded clips instead. Locally the API key still works unchanged.

### D-033 · Every linked official form is pre-filled; letter boxes and tick boxes are printed as a person would (2026-12-04)
All 10 official forms linked to a procedure now have a reviewed field map: income (Imbulpe and Beruwala), birth, death and marriage copies (B 63, B 63A, B 121), senior citizen ID, land register copy and search (A32(A), A33(A)), the NIC application (DRP 1, 7, 8) and the late NIC statement. Boxes are measured from the scans' ruled lines, the PDFs' own vector grids or their text layers, and every map was checked on a rendered sample fill. Character and residence certificates have no official form, so the request letter covers them. The RGD translation form is not linked to any procedure and stays unmapped.
- **Letter boxes.** The NIC form asks for one letter per box. A field can declare `cells` (and `cellRows`); the overlay writes one letter per box, where a Sinhala or Tamil letter keeps its vowel signs, virama and ZWJ-joined consonant. Dates become YYYYMMDD digits, NIC and phone numbers lose spaces, block-letter fields are upper-cased, and words wrap whole when they can.
- **Tick boxes.** A choice answer can carry its own `bbox`; the chosen one gets a drawn tick. One answer may have no box, so a first NIC application ticks none of the duplicate reasons.
- **Several forms per procedure.** The form screen lists every mapped form of the procedure and opens the one named by `?form=`, which the checklist items now link to.
- **Profile first.** Sex and civil status start on the profile's answer; the citizen's own pick wins.
All maps stay `demoData: true` until an officer at the issuing office reviews them.

### D-032 · Gemini outages degrade, they don't decline everything (2026-12-04)
Found on the first live runs with a free-tier key: Gemini Flash returned 503 (high demand), 504 (deadline) and 30+ s waits, while structured output was rejected outright because our strict schemas carry `additionalProperties` (400). Changes:
- The schemas sent to Gemini are lenient copies (`llm.schema.for_gemini`); replies are still validated against the strict models.
- Every agent model call has a per-call limit (`GOVNAV_GEMINI_TIMEOUT_S`, default 12 s) and one quick retry on 429/500/503 (`llm.adk`).
- If the router still fails, the deterministic router picks from the same candidates, marked FALLBACK in the trace. The gate, the grounding guard and the verified template answer still apply.
- Start-up waits out embedding rate limits and caches each batch. If embeddings still fail, the service starts on the n-gram embedder.
- Model IDs can be switched in `.env` (`GOVNAV_MODEL_FLASH`) when a model is overloaded.

### D-031 · Offline and 3G: a hand-written service worker, one language per page (2026-11-29)
The brief asks for fast loading on 3G and a checklist and Visit pack that open offline.
- **One language per page.** Client code imports `i18n/config` (no data). The root layout sends the current language's citizen messages; the officer layout adds its four namespaces with `I18nExtend`; switching language fetches `/i18n/<lang>?v=<hash>` (static, precached). This took ~41 KB gzip of three-language dictionaries out of every route's first-load JS. jsQR, the QR encoder and the voice recorders load on first use. Home streams the procedure cards, so the hero never waits on the agent service.
- **Service worker** (`apps/web/public/sw.js`, no plugin). Static assets: stale-while-revalidate. Pages: network first with a 4 s timeout, then the saved copy, then `/offline` (three languages, lists what is saved). Pages carry the language and text-size cookies, so a saved copy is used only when the network is slow or gone; the provider also follows the cookies on mount. Client-side navigations fetch no HTML, so the page asks the worker to save the checklist, Visit pack, requests, profile and Home pages and the scripts their HTML names.
- **Never cached:** non-GET, other origins (the agent API, `/v1/*`), `/officer`, RSC payloads, requests with credentials headers. Personal data stays in IndexedDB; server-rendered pages hold only public procedure and office facts.
- **Deploys:** bump `VERSION` in `sw.js`. The new worker fetches fresh HTML (and its scripts) for every saved page at install and deletes the old static cache when it activates. Saved pages live in `govnav-pages-v1`, whose name does not change with `VERSION`, so a deploy never loses a checklist or Visit pack saved for the office visit; change `PAGES_FORMAT` only if old saved pages can no longer be read. Language files are fetched as `/i18n/<lang>?v=<dictionary hash>`, network first, so the first switch after a deploy gets the new messages.
- Checked by Playwright (`apps/web/e2e`): axe and tap targets on every route at 375/1280 px, and `context.setOffline(true)` after one visit.

### D-030 · A message must name a procedure before it can switch to one (2026-11-29)
Found by the evaluation suite. "how much does it cost?" after a death-certificate answer was answered as the NIC, and "I need a certificate" was answered as the character certificate. Both messages use only words that many records share, and retrieval scores alone picked one. The retriever now marks a procedure as *anchored* when the message has a distinctive word for it: a content word (not a function or follow-up word, not a number) used by at most a third of the procedures. Words match across Sinhala/Tamil case endings and small Latin typos. A content word used by no record ("passport") is *unknown*.
- A *generic* message (no anchors, no unknown words) cannot move the conversation to another procedure. With a procedure in view it is a follow-up; with none, it gets a "please say which one" decline.
- Any unknown content word rules out a follow-up, so "passport ekak ganna puluwanda?" after an income question declines.
- Anchored procedures rank first. One that leads the runner-up by at least 0.05 may pass at 85% of the retrieval threshold. One matched only by shared words never does.
- The Gemini router sees the `anchored` flag. The gate enforces the same rules either way.

Offline result: 66/80 → 87/90 turns, wrong answers 7 → 1. Ten held-out cases were written after the rule and scored once. They exposed the unknown-word bug above (9/10, then 10/10 after the fix). The remaining wrong answer is "government pension": "pension" appears only in the death certificate summary, so offline it resolves to the senior citizen ID. *Update 2026-12-04:* the live Gemini run routes it the same way, so semantics alone don't fix it. It needs a pension record or a curated list of services we don't cover.

### D-029 · Procedure editor: verified, not generated (2026-11-29)
A circular is drafted by Gemini Pro, or offline by a rule-based reader (fee, processing time, documents and eligibility only; it needs a text layer and returns 503 otherwise, labelled "not AI" in the UI). Every quote is matched against the source text, ignoring case and whitespace. Quotes that don't match are dropped with a warning, and fields left without a quote show "No source: check". Scans are checked against Gemini's own transcript (stored as `<sha>.pages.json`), get confidence 0.6 and a "compare with the image" chip. Nothing is live until a signed-in officer approves. On approval the server stamps `verifiedBy`, `verifiedAt` (Sri Lanka date), `sourceRef`, version + 1 and `fieldSources`. A record changed since drafting is refused with 409. Revisions keep the live `demoData` flag unless the officer clears it, and access-code sessions always publish `demoData: true`. Publishing writes `data/procedures/<id>.json` and rebuilds retrieval in place. Firestore publishing returns 501 until it is deployed.

### D-028 · Voice engines per language, audio never stored (2026-11-29)
Speech to text: Gemini Live for si/ta/en. If that fails, a recorded clip goes through Gemini Flash audio understanding, then browser Web Speech. Web Speech support for si-LK/ta-LK is undocumented, so `language-not-supported` counts as "engine unavailable". Read-aloud: Gemini TTS for all three languages. Cloud Text-to-Speech has no si-LK voice, so the only fallback is browser `speechSynthesis`, and only when a voice for that language is installed. Flash is used for clips rather than the dedicated transcribe model, which does not list Sinhala or Tamil. `GOVNAV_MODEL_TRANSCRIBE` overrides this. Transcription runs at temperature 0 with minimal thinking and a JSON schema, so thinking tokens can't cut off the transcript. Live tokens are single-use, last 2 min (1 min to start a session), are locked to a transcription-only config and use v1beta. Clip audio stays in memory with a 4 MB cap counted as bytes arrive, so it never touches disk, and it is never logged. Live audio goes straight from the browser to Google. The TTS cache holds only public answer text (at most 64 entries, 48 MB). An engine that will keep failing is remembered as failed for the visit; network errors are retried. The ask bar never auto-sends a transcript.

### D-027 · Insights are anonymous and minimal (2026-11-29)
Ask and visit events are append-only JSONL, one file per UTC month under the runtime dir, moving to Firestore at deploy time. An ask event stores only time, language, variety, intent, procedureId, declined/reason, mode and latency: no session, request, device or IP ids. Only declines for `low_confidence`, `out_of_scope` or `error` keep their text, so officers can close knowledge-base gaps. That text has NICs, phones, e-mails and runs of 6+ digits masked and is capped at 160 characters. Names can't be removed reliably, and the dashboard says so. Greetings don't count as questions. Windows are 7/30/90 Sri Lanka days. Visit feedback is `{procedureId, success, reason, language, officeId?}`, asked once per request, and rate-limited per client (10/min) and globally (120/min). The global limit stays until `client_key()` stops trusting the left-most `X-Forwarded-For` entry. `scripts/insights/seed_demo.py` writes only `sample:true` events, the dashboard shows an "Includes sample data" banner for them, and `--clear` removes exactly those.

### D-026 · Counter view keeps the Visit pack on the officer's device (2026-11-29)
The QR is decoded (BarcodeDetector, else jsQR) and checked with the strict GNV1 decoder, all in the browser. The camera opens only on tap, and frames or photos are never uploaded. Only the anonymous outcome `{procedureId, success, reason, language, officeId}` is sent, built from an allow-list. The view warns when a pack is more than 30 days old, future-dated or unreadable, when its document count no longer matches the record, or when its form belongs to another procedure. An office in the same district and DS division that handles the procedure counts as a normal step, because the income certificate starts at the GN even though the pack names the DS. The officer still confirms the citizen's GN division. "Draft" shows only for unapproved records; "Sample data" shows for `demoData`. The chosen counter office is remembered in localStorage.

### D-025 · Offices: curated first, location stays with the citizen (2026-11-29)
Distances are computed in the browser. `/v1/offices` takes no coordinates; the default reference point is Kuruwita town, and the device position is asked for only on tap. Queue status is runtime state (`RUNTIME_DIR/queue`), not reviewed knowledge-base content. It is re-applied at start-up (corrupt files are skipped), and "busy" expires at Sri Lanka midnight. All office readers go through `LocalKnowledgeBase.set_office_view()`, so `offices()`, `get_office()` and `offices_for()` see the expiry. Google Places (New) data is shown beside the curated record, never instead of it. It is fetched only with a server key and a `placeId`, with a field mask, a 4 s timeout and a 6 h cache per place and language, and it is labelled as Google's data. The Maps JS API loads only when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set. Otherwise the app shows "Open in Google Maps" links and a keyless embed. Map labels keep the language they first loaded in until a full page reload.

### D-024 · Citizen location in chat is opt-in and per turn (2026-11-29)
`AskRequest.near` is off by default and rounded to about 1 km on the device. On the server it lives only in ADK `temp:` state for one turn. It is never logged, never put in a prompt or tool result (office_agent sees only `location_shared`), and never stored in session events. Distances and the nearest-first order appear only in that turn's response. The stored card lists offices in id order with no distances. Known limit: which offices appear still hints at the area.

### D-023 · Chat delegates are deterministic-first (2026-11-29)
Every accepted answer card carries the checklist (from `record.requiredDocuments`, in the answer language) and up to 3 office chips ranked from knowledge-base records. `checklist_agent` may only add tips, and each one must pass `facts.check_tip` (no new numbers, fees, offices, documents or procedures, and the correct script). Offline, tips are only the record's own notes, word for word. `office_agent` must choose from `find_offices` results. It is capped at 4 model calls, and a turn at 12, via RunConfig. Offline, `OfflineLlm` returns tool calls and ends with ADK's `set_model_response`, so tests exercise ADK's real function-calling loop.

### D-022 · M3 features are packaged so they can be built in parallel (2026-11-24)
Each M3 feature owns a backend package with its own router (`offices/`, `editor/`, `insights/`, `voice/`, each with `api.py` and a `setup()` hook wired once in `api/main.py`). It also owns its own i18n file, `apps/web/src/i18n/features/<namespace>.json`, which holds all three languages side by side, so parity is reviewed in one place. Mutable runtime state (queue status, procedure drafts, insights events) goes through `runtime.py` stores under a gitignored `.runtime/` folder locally, and moves to Firestore with the deploy milestone. The reviewed knowledge base in `data/` stays separate from runtime state.

### D-021 · Officer sign-in: Google via Firebase, plus an allow-list (2026-11-24)
Officers sign in with Google through Firebase Authentication. The API verifies the Firebase ID token itself: signature against Google's certificates (cached for their max-age), audience and issuer for `FIREBASE_PROJECT_ID`, a verified e-mail, the `google.com` provider, and membership of `GOVNAV_OFFICER_EMAILS`. The officer's Google display name is what approvals record as `verifiedBy`. The interim access code from D-020 remains as a dev/demo fallback, but anyone using it is recorded as "Demo officer (access code)", so a demo approval can never pass for a named officer's. The Firebase SDK loads only on `/officer` pages, so citizens never download it.

### D-020 · Form Studio uses an interim officer access code (2026-11-24)
Officer endpoints (`/v1/officer/forms/*`) need `X-Officer-Token` to match `GOVNAV_OFFICER_TOKEN`. They are disabled when it is unset, and the check is constant-time. This lets the Form Studio be built and demoed now. M3 replaces it with Firebase Google sign-in plus an allow-list of officer emails. Publishing requires a named approving officer, and nothing is live before that.

### D-019 · Imbulpe DS income form as the demo form (2026-11-24)
Kuruwita DS publishes no downloadable income-certificate form. The Imbulpe DS form, from the same district, is a real, scanned, flat official form, which is exactly the hard case the pipeline must handle. It is labelled `demoData` and attributed to Imbulpe. Kuruwita's own form can be added by an officer through Form Studio in minutes.

### D-018 · Fill statuses and an honest "% filled" (2026-11-24)
Every field is `auto` (from a confirmed profile value), `confirm` (AI-written or transliterated, which the citizen must tick), `input` (typed in the app, such as income figures), `manual` (signature, done in front of the officer) or `officer` (never printed). "% filled" ignores officer sections and counts optional sections only when used. The signature counts as not done, so the badge never claims 100% for a form that still needs a hand. The PDF is generated only after each `confirm` field is ticked and the citizen confirms all values.

### D-017 · PDF overlay with HarfBuzz shaping and embedded Noto Sans (2026-11-24)
Sinhala and Tamil need complex shaping (for example ශ්‍රී and க்ஷ). pdf-lib cannot shape, so overlay happens server-side with PyMuPDF's HTML engine (HarfBuzz). The font is picked per value by script, and **Noto Sans Sinhala/Tamil** (OFL) are embedded and subset (an income form stays around 1 MB). Values shrink to fit their box rather than overflow onto officer sections. Known limitation: copy/paste text extraction from shaped clusters is imperfect, but the printed form is correct, and tests check the ink lands inside each box.

### D-016 · Follow-up continuity is gated on query novelty (2026-11-24)
Found in browser testing: after an income-certificate answer, "How do I renew my passport?" was answered as the income certificate, because short follow-ups kept the procedure in view. The retriever now reports **novelty**, the share of query words that appear in no verified record. A small trilingual lexicon of fee/time/documents/office/form words always counts as known. The root gate allows continuity only when novelty < 0.34, so "gasthuwa keeyada?" continues and "renew my passport" declines. This is enforced in code, so it holds for the Gemini router too.

### D-015 · Short, officer-approved fee/time labels (2026-11-24)
Official fee rules are paragraphs (for example "1.27% of yearly income…"), but the Office · Fee · Time card needs a glanceable value. `Fee.short` and `ProcessingTime.short` are optional LocalizedText labels, and every number in them is checked against the full approved text. The card shows the short label, and the detail page and the model also see the full rule.

### D-014 · Honest provenance on seed records (2026-11-24)
Seed records were researched from official sources and adversarially re-checked, but no Kuruwita DS officer has approved them yet. They carry `verifiedBy: "ByteMe research team (pending Kuruwita DS officer review)"`, and every record that relies on another DS's practice or an unconfirmed fact has `demoData: true`. The UI shows both. In the pilot, a named officer re-approves each record in the Procedure editor (M3).

### D-013 · Answer language follows the citizen, not the UI (2026-11-24)
Sinhala script and Singlish get Sinhala answers, Tamil script and Tanglish get Tamil answers, and English gets English answers, whatever the UI language. Someone who types in English inside the Sinhala UI gets English. The UI chrome stays in the selected language.

### D-012 · Retrieval: IDF-weighted lexical coverage (2026-11-24)
Unweighted coverage let generic words ("certificate", "venum") outvote the distinguishing word, which sent a Tamil income-certificate question to the character certificate. Coverage is now IDF-weighted at procedure level, and words found in no procedure weigh most. In-scope queries score 0.76–1.0 and out-of-scope ones ≤ 0.32 (threshold 0.45).

### D-011 · Local agent port 8787 (2026-11-24)
Windows reserves 8080 on the dev machine. Local dev uses `PORT=8787`, and Cloud Run injects its own `PORT`.


### D-010 · Initial two-person team ownership split (2026-11-24)
At the time of this decision, the team had two developers. Member 2 owned Form Studio, form maps, the PDF overlay, `form_fill_agent` and preview/download; Member 1 owned the rest. Schemas are a shared contract. See `CONTRIBUTING.md` for the current team and ownership.

### D-009 · Git flow: `main` ← `develop` ← `feat/*`, one PR per milestone (2026-11-24)
This lets the judges see milestone PRs into `main` with reviewable diffs, while feature branches keep each piece of work attributable.

### D-008 · Offline mode through ADK, not around it (2026-11-24)
Gemini credits arrive 1–7 Dec. Rather than mocking the agent layer, we implement a deterministic `OfflineLlm` (an ADK `BaseLlm` subclass). The **same ADK agent tree** (orchestrator, router, info …) runs in dev, CI and evals without a key. Switching to Gemini is a config change (`GOVNAV_LLM_MODE=auto` + `GEMINI_API_KEY`). The offline model routes by retrieval rank and writes template answers from record fields, which also gives a groundedness baseline for the evals.

### D-007 · Orchestration: custom ADK root agent with deterministic gates (2026-11-24)
The root is a custom ADK `BaseAgent` (`govnav_root`). It runs retrieval, then `router_agent` (Gemini Flash, structured `RouteDecision`), then **code-level gates** (the chosen procedure must be one of the retrieved candidates, and the confidence must be at or above the threshold), then delegates to `info_agent`, `checklist_agent`, `form_locator_agent`, `office_agent` or `form_fill_agent`. This follows "Gemini decides, deterministic code guarantees correctness": an LLM can never put a procedure, fee or office into an answer that retrieval did not return.

### D-006 · Hybrid retrieval with honest decline (2026-11-24)
Dense retrieval uses Gemini embeddings over names, synonyms and example questions in si/ta/en/Singlish/Tanglish. It is combined with BM25 over the same text using script-aware tokens (character n-grams for Sinhala/Tamil). Reciprocal Rank Fusion merges the two, and the result is calibrated into a 0–1 confidence. Below `GOVNAV_RETRIEVAL_THRESHOLD`, the assistant declines, points to the nearest office and 1919, and logs the gap to Insights. Embeddings are versioned by model id and content hash, so rebuilds are idempotent.

### D-005 · Pydantic is the schema source of truth (2026-11-24)
The backend validates every record and every model output, so the Pydantic models are canonical. JSON Schema is exported to `packages/shared`, and TypeScript types are generated from it. One definition, no drift.

### D-004 · Python dependency pins (2026-11-24)
`google-adk 2.15` requires `google-genai <3`, so `google-genai` is pinned to 2.34.x through ADK. `requires-python` is `>=3.11,<3.14`.

### D-003 · Seed procedures (2026-11-24)
Nine procedures for Kuruwita DS / Ratnapura: income, character and residence certificates; certified copies of birth, marriage and death certificates; NIC application/replacement; senior citizen ID; one land procedure. The deck says "42 procedures". The prototype ships with the researched nine, and the UI shows the true count, never 42.

### D-002 · Forms: official where available, faithful recreation otherwise (2026-11-24)
Where an official form PDF is published online (DS / RGD / DRP sites), we use it. Otherwise we recreate the layout, mark it `demoData: true`, and label it "Sample layout, confirm with office". It still goes through the real Form Studio pipeline.

### D-001 · Brand palette follows the brief, not the hi-fi mock (2026-11-24)
The hi-fi Figma uses navy/mint. The brief replaces this with the government palette (#B31C1C, #5C0F0F hero, gold/saffron/green from the logo). Layout and interaction model are kept from the hi-fi screens.
