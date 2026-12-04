# GovNavAI: submission draft

Ready-to-paste text for each field of the DevFest Sri Lanka 2026 submission template. Fields marked **[TEAM]** need something only the team can provide: a link, a screenshot or a confirmation. Evaluation numbers come from the suite run with live Gemini on 4 December 2026, shown beside the offline numbers. Re-run with `pnpm evals --mode gemini --out evals/gemini` after deploying with full quota.

---

## 1. Overview

**Project name:** GovNavAI

**One-line pitch:** Sri Lankan government paperwork in your own language, ending in an official form that is already filled in.

**Track:** Government Digitalisation

**Team:** ByteMe, University of Ruhuna

---

## 2. Problem & impact

**The problem and who it affects**

Kumari Rathnayake is 52 and runs a small grocery shop in Kuruwita, Ratnapura District. Her daughter needs an income certificate to claim a Mahapola scholarship. Kumari went to the Divisional Secretariat three times in two months. She was sent home once for a document nobody told her to bring, once for the wrong form, and once because it was the wrong office. That cost her three working days, and she still has no certificate.

She is not an exception. Sri Lanka has 21.78 million people in 6.03 million households, 331 Divisional Secretariats and 14,022 Grama Niladhari divisions (Census of Population and Housing 2024). Nothing tells a citizen which of those doors is theirs, or what to carry through it. The phone is not the barrier: there are 124.9 mobile connections per 100 people, and 80.3% of internet use is on a smartphone, but only 19.1% of households own a computer (TRCSL Q4 2024; DCS Computer Literacy Statistics 2024). Government websites are fragmented, English-heavy and built for desktops.

**Impact in the track**

- **What it costs:** 6.03 M households × about 1.5 civil-document tasks a year gives 9.05 million interactions. If 35% need a repeat trip, that is 3.17 million wasted journeys. At the Rs 1,800 gazetted minimum daily wage, that is about **Rs 5.7 billion a year** of citizens' time, and about 528,000 hours of officer time. The 1.5 tasks and the 35% rate are our assumptions, and we label them as such; the rest is published data.
- **The measure we build around:** *first-visit success rate*, meaning the citizen gets what they came for on the first trip. Every answer ends in an office, a fee, a processing time, a checklist and the official form already filled in. The Visit pack QR lets the officer see in seconds that the citizen came prepared. A one-tap "How did your visit go?" in the app and the officer's Counter view both feed this number into the Insights dashboard.
- **Who it reaches:** Sinhala, Tamil and English speakers, including code-mixed Singlish and Tanglish typed in Latin letters. It runs on the phone the citizen already owns, with large tap targets, adjustable text size, read-aloud and voice input.
- **Why an office can adopt it:** officers keep control. They publish forms through Form Studio, approve every procedure record, see the questions the system could not answer, and set their office's queue status.

---

## 3. Solution & Google AI

**What we built**

A trilingual web app (an installable PWA) and an officer console, backed by a multi-agent service built with Google's Agent Development Kit.

- **Ask:** type or speak a need in Sinhala, Tamil, English, Singlish or Tanglish. The answer gives the office, fee and processing time, cites its source, and carries the document checklist and the nearest offices.
- **Checklist:** the exact documents for this case, tickable, saved on the device and resumable from Home.
- **Profile from documents:** a photo of the NIC or a utility bill fills in the profile. The citizen confirms every value, and the image is discarded after extraction.
- **Form:** the app finds the official form and fills it from the profile. Each field is marked as auto-filled, to check, to type, or for the officer only. The PDF is print-ready, with Sinhala and Tamil text shaped correctly on the real official layout. All 10 official forms linked to the nine procedures are mapped, including the NIC application's letter boxes (one Sinhala, Tamil or English letter per box) and its tick boxes.
- **Request letter:** for services that need a letter (character or residence certificate, or any request), Gemini words a formal letter in the citizen's language from what they say, addressed to the right office; numbers and script are checked and the citizen edits and confirms it before printing.
- **Visit pack:** a one-page summary of the office, hours and checklist, with a QR code for the counter.
- **Offices:** Grama Niladhari, Divisional Secretariat and District offices, with open/closed status in Sri Lanka time, queue status set by officers, and directions.
- **Officer console:**
  - Form Studio: AI detects the fields on any scanned form; an officer reviews and publishes.
  - Procedure editor: AI drafts a procedure record from a circular, with a checked citation for every field; an officer approves.
  - Counter view: scans the Visit pack QR.
  - Insights: top procedures, declined questions (gaps in the knowledge base), language split and first-visit success.

**Google AI products used**

- Gemini Flash (`gemini-3.8-flash`): routing, plain-language answers, checklist tips, office choice, NIC and bill photo extraction, voice clip transcription.
- Gemini Pro (`gemini-3.1-pro-preview`): Form Studio field detection; drafting procedure records from circulars.
- Gemini Embeddings (`gemini-embedding-001`, 768 dimensions): retrieval over the verified knowledge base.
- Gemini Live API (`gemini-3.8-live`): real-time Sinhala, Tamil and English voice input, using single-use ephemeral tokens.
- Gemini TTS (`gemini-3.8-flash-tts`): read-aloud in all three languages. Cloud Text-to-Speech has no Sinhala voice, so Gemini TTS is the only option that covers all three.
- Gemini also writes the **request letters** (character or residence certificate, or any request) in the citizen's language, addressed to the verified office.
- **Vertex AI:** on Cloud Run every Gemini call goes through Vertex AI as the service account, billed to the project, with no key in the service. The Gemini API key is used only to mint Live voice tokens.
- **Model Armor:** every citizen message, and every letter request, is screened for prompt injection, jailbreak and harmful content before Gemini sees it.
- Google Agent Development Kit (ADK): the multi-agent system.
- **Cloud Run** (asia-south1, Mumbai, the closest region to Sri Lanka) for the agent service and the web app, built by **Cloud Build** into **Artifact Registry**, with keys in **Secret Manager**.
- **Firestore:** officers' queue status, procedure drafts and the anonymous Insights events, so they survive restarts and redeploys.
- **Firebase Authentication** (officer Google sign-in, with an allow-list) and App Check.
- Google Maps Platform: Maps JavaScript API, Places API (New) and Directions links.

**How we use Google AI**

Gemini does the understanding. Deterministic code guarantees the facts.

1. **`govnav_root`** is a custom ADK agent. For every question it runs:
   - hybrid retrieval: Gemini embeddings plus BM25 over each procedure's names, synonyms and example questions in five input varieties;
   - **`router_agent`**, which picks the intent, the reply language and one candidate procedure as structured output;
   - a **deterministic gate**, which decides whether to answer or decline.
2. **`info_agent`** explains the procedure in warm, everyday language, using only the record's facts.
3. **`checklist_agent`** adds tips, each checked so it cannot introduce a new fee, office or document.
4. **`office_agent`** chooses offices through the `find_offices` tool.
5. **`form_fill_agent`** maps the profile onto a reviewed form map and writes the "purpose of request" field.
6. A **grounding guard** rejects any reply that contains a number or office that is not in the record. The citizen then gets the verified template instead.
7. Gemini Pro reads uploaded forms and circulars; officers review everything before it goes live.

**Architecture:** see `docs/ARCHITECTURE.md` and the diagram below.

![GovNavAI architecture](architecture.png)

**Other tools:**
- Web: Next.js 16, React 19, Tailwind CSS 4.
- Agent service: FastAPI and Pydantic. Pydantic is the single source of truth for schemas; JSON Schema and TypeScript types are generated from it.
- PDFs: PyMuPDF with HarfBuzz shaping and Noto Sans Sinhala/Tamil for the overlay, and PDF.js for the in-browser preview.
- Testing: Vitest, pytest and Playwright.
- Delivery: Docker, Cloud Build and GitHub Actions.

---

## 4. What's new

- **Verified, not generated.** Every fee, office, document and form number comes from a record with a source and a named officer's approval. The model writes the wording; it never writes the facts. Below the confidence threshold the app says so honestly and points to the office and the 1919 GIC hotline, and that decline becomes a to-do on the officer's Insights screen.
- **It ends in the real form.** AI reads a flat, scanned government form and pre-fills it, with correctly shaped Sinhala and Tamil, on the official layout. Fields the citizen must sign or the officer must complete are shown as such.
- **Built for the counter as well as the citizen.** The Visit pack QR, the officer's Counter view and queue status make it something a Divisional Secretariat can run, not just a chatbot.
- **Code-mixed Sri Lankan input.** Singlish and Tanglish ("mata income certificate ekak ona") are first-class, and evaluated separately.
- **A message must name a procedure before the app answers it.** "how much does it cost?" stays on the procedure the citizen is already asking about. "I need a certificate" gets "which one?" instead of a guess. "Can I get a passport?" gets an honest decline, even in the middle of a conversation.

---

## 5. Working prototype

**Demo video:** **[TEAM]** link, recorded from `docs/DEMO_SCRIPT.md`.

**Repository:** https://github.com/MohamedSharfan/GovNavAI

**Live link:** https://govnav-web-wr2lfcwmgq-el.a.run.app (Cloud Run, asia-south1; deployed with `scripts/deploy/deploy.sh`, see `docs/DEPLOY.md`).

**What works today** (precise and honest):

- The whole citizen journey works end to end on the seed area (Kuruwita DS, Ratnapura District): ask in five input varieties, answer with source, checklist with saved progress, profile, filled official PDF, Visit pack with QR, offices, and My requests.
- The officer console works: sign-in, Form Studio, the Procedure editor with citation checking, the Counter view with QR reading, queue status and Insights.
- The knowledge base covers 9 procedures and 12 offices, researched from official sources (RGD, DRP, DS websites, gazettes). Each has a cited source and is checked against it. The records are labelled as sample data until a Kuruwita DS officer reviews them.
- **Evaluation:** 90 citizen queries across Sinhala, Tamil, English, Singlish and Tanglish. They include near-miss and off-topic declines, an unsafe request, prompt injection, personal-data cases, follow-ups and 10 held-out cases. The suite was run with live Gemini on 4 December 2026, and also with the offline stand-in:

  | Metric | Gemini | Offline |
  |---|---|---|
  | Answer accuracy | **100%** | 97.0% |
  | False declines | **0** | 2 |
  | Wrong answers | 1 of 90 | 1 of 90 |
  | Decline recall | 94.1% | 94.1% |
  | Reply language correct | 100% | 100% |
  | Input variety correct | 100% | 100% |
  | Grounded answers | 95.7% | 100% |
  | Fee facts correct | 100% | 100% |
  | Latency p50 / p95 | 9.3 / 17.9 s | 57 / 103 ms |

  Notes on the Gemini run:
  - The model was `gemini-3.5-flash-lite` with Gemini embeddings, on a free-tier key, because the larger Flash models were overloaded that day.
  - In 3 of 90 turns Gemini was unavailable, and the rule-based fallback routed them.
  - In 3 answers the grounding guard rejected Gemini's wording and served the verified template instead. The citizen still got correct facts.
  - The full reports are `evals/gemini/REPORT.md` and `evals/REPORT.md`.

  Gemini mode, by input variety (all checks passed):

  | Input variety | Passed |
  |---|---|
  | Sinhala | 10/10 |
  | Tamil | 8/9 |
  | English | 10/10 |
  | Singlish | 8/9 |
  | Tanglish | 8/9 |

  Each miss in Tamil, Singlish and Tanglish was one of the 3 template replacements: the right procedure, with the template's wording.
- **Limits right now:**
  - The free-tier key has no Gemini Pro quota, so Form Studio's AI field detection and AI procedure drafting run once billing or the credits are active. Until then the procedure editor uses its labelled rule-based reader.
  - Latency on the free tier is 9–18 s per answer. Paid quota and a full Flash model should bring this down; **[TEAM]** re-measure after deploying.
  - The one remaining wrong answer is "How do I apply for my government pension?". Both modes route it to the senior citizen ID, because the knowledge base has no pension procedure and the question shares words with that record. Adding a pension record, or a curated "not covered" list, would close it.
  - Form filling: on the reviewed Imbulpe DS income certificate form, 6 synthetic citizens (Sinhala, Tamil and English profiles, with and without AI transliteration) give 100% field status accuracy (45 fields), 100% value accuracy (22 values) and 100% placement measured from the rendered PDF, with no stray ink. The other 9 linked official forms (Beruwala income, B 63, B 63A, B 121, senior citizen ID, A32(A), A33(A), NIC application, late NIC statement) were mapped on 4 Dec 2026 and each checked on a rendered sample fill; they are not yet in the scored suite.

---

## 6. Responsible AI & what's next

**Risks and safeguards**

- **Wrong information costs a citizen a trip.**
  - Facts come only from officer-approved records, each with a `sourceRef` and `verifiedAt`.
  - A deterministic gate declines low-confidence or unnamed requests.
  - A grounding guard replaces any reply that invents a number or office.
  - Declines point to the office and the 1919 hotline, and are logged as gaps for officers.
- **Privacy (Sri Lanka PDPA No. 9 of 2022).**
  - The profile, requests and Visit packs live only on the citizen's device. There is a consent screen in all three languages and a "Delete my data" button.
  - Document photos are discarded after extraction, and voice audio is never stored.
  - NIC numbers, phone numbers and e-mails are redacted from logs and from insights. Insights events carry no session or device identifiers.
  - Location is opt-in, rounded to about 1 km, and never stored.
- **Abuse and prompt injection (Model Armor).** Google Cloud Model Armor screens each message before any agent runs. A flagged message gets a polite decline in the citizen's language with the 1919 hotline, and its text is never kept. It fails open on an outage, because the agents are grounded anyway. On real questions in four languages it flagged none, and it caught every attack we tried (D-036).
- **Uploaded content is data, never instructions.**
  - Circulars and forms are only extracted from.
  - Every model output is validated against a schema.
  - Drafted facts without a matching quote in the source are dropped.
  - Prompt injection is part of the evaluation set.
- **Human in the loop.** Procedure records and form maps go live only after a named officer approves them. Citizens confirm every auto-filled value before the PDF is generated. The app says plainly that GovNavAI prepares the citizen and the office decides.
- **Fairness across languages.** Results are reported separately for Sinhala, Tamil, English, Singlish and Tanglish, and code-mixed input is a first-class test case.

**What's next** (matching our roadmap)

1. **Kuruwita pilot:** 42 procedures with a named officer liaison, measured on first-visit success.
2. **Full Tamil end to end and 150 procedures,** covering one complete district.
3. **WhatsApp and IVR,** for citizens who will never install an app.
4. **About 600 procedures nationally,** integrated with SLUDI for identity and GovPay for fees, plus Gemma on-device so the app works offline.

---

## 7. Bonus

- **Gemini credits:** **[TEAM]** confirm the claim, with a screenshot of the credits page (1–7 December).
- **Google Antigravity:** **[TEAM]** describe what the team built or reviewed in Antigravity and attach proof, such as screenshots or session exports. We only claim what we can show.

---

## 8. How we built it

- **AI tools:**
  - Claude Code (Claude Opus) built and reviewed most of the code, in parallel feature branches. Each feature was built, then reviewed adversarially and fixed before merging.
  - **[TEAM]** Google Antigravity: add how it was used.
  - Gemini is the product's runtime AI.
- **Process:**
  - Branches go `main` ← `develop` ← `feat/*`, with one PR per milestone (M1 foundation, M2 core journey, M3 adoption and reach, M4 proof).
  - Design decisions are recorded in `docs/DECISIONS.md`.
  - Every change passes lint, type checks, about 440 unit tests, the trilingual evaluation suite and a Playwright end-to-end test of Kumari's journey.
- **Research:** the procedures were researched from official public sources (rgd.gov.lk, drp.gov.lk, Divisional Secretariat sites, gazettes and parliamentary reports). In M4, each record was checked again against its cited source.
