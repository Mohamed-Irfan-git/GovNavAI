# Deploying GovNavAI (Cloud Run + Firebase)

This is the runbook for putting GovNavAI on a public URL for the judges. Two Cloud Run
services do the work:

| Service | Image | What it is |
|---|---|---|
| `govnav-agents` | `services/agents/Dockerfile` | Google ADK agent service (FastAPI). Reads the reviewed knowledge base and the official form PDFs from `data/` (copied into the image), fills PDFs with PyMuPDF and the Noto Sans Sinhala/Tamil fonts. |
| `govnav-web` | `apps/web/Dockerfile` | Next.js standalone server: the citizen PWA and the officer console. |

Firebase supplies officer Google sign-in, security rules for Firestore and Storage, and,
optionally, a `*.web.app` address through Hosting. Everything runs in **`asia-south1`
(Mumbai)**, the closest Cloud Run region to Sri Lanka.

`scripts/deploy/deploy.sh` does all of the Google Cloud work. It is idempotent, so the
same command ships every later update too. The steps the team has to do by hand are
below.

---

## 1. One-time setup (team)

### 1.1 Google Cloud project and billing
1. Open <https://console.cloud.google.com/projectcreate> and create a project, for
   example `govnav-devfest`. Note the **project ID**.
2. Billing → link a billing account. Cloud Run, Cloud Build and Artifact Registry need
   billing to be on, even inside the free tier.
3. Billing → Budgets & alerts → create a budget (for example USD 20) with e-mail alerts
   at 50/90/100 %.

### 1.2 Gemini credits and the API key (1–7 December)
Until the key exists the service runs in **offline mode**: the same ADK agent tree on a
deterministic local model. The app works end to end in this mode, so deploy now and add
the key later.

1. Claim the DevFest Gemini credits for the project during the 1–7 December window.
2. Google AI Studio (<https://aistudio.google.com/apikey>) → Create API key → choose
   **this** project, so usage is billed against the credits.
3. Cloud Console → APIs & Services → Credentials → the new key → API restrictions →
   restrict it to the **Generative Language API**.
4. Store it (see [§3, adding the Gemini key later](#adding-the-gemini-key-later)). Never put it in `.env` on a shared
   machine or in a chat.

**Vertex AI (default on Cloud Run, D-034).** The deployed agent service calls Gemini through
Vertex AI as its service account (`roles/aiplatform.user`, location `global`), billed to the
project with no key and none of the Gemini API free-tier limits. The script grants the role
and sets `GOVNAV_GEMINI_VERTEX=1`. The API key is still worth storing: Gemini Live
streaming voice needs it (Vertex AI has no ephemeral tokens), and without it voice falls back
to recorded clips. Pass `GOVNAV_GEMINI_VERTEX=0` to use the key for everything.

### 1.3 Google Maps keys (optional)
Without keys the app shows a static fallback map and the curated office data only.

| Key | API | Restriction | Where it goes |
|---|---|---|---|
| Browser key | Maps JavaScript API | **Application restriction: HTTP referrers**: `https://govnav-web-*.asia-south1.run.app/*`, the exact web URL that deploy.sh prints, `https://<project>.web.app/*`, `http://localhost:3000/*` | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (public: it ends up in the browser bundle) |
| Server key | Places API (New) | **API restriction: Places API (New)** only (Cloud Run has no fixed egress IP) | `GOOGLE_MAPS_API_KEY` → Secret Manager |

Enable both APIs in APIs & Services → Library first.

The offices map uses advanced markers, which need a **Map ID**. Google's `DEMO_MAP_ID`
works and is the default. For a styled map, create one in Google Maps Platform → Map
management (type JavaScript, vector) and pass it as `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`. It
is public, like the browser key. Never pass it as an empty string: the app only falls
back to `DEMO_MAP_ID` when the variable is unset.

### 1.4 Firebase project
1. <https://console.firebase.google.com> → **Add project** → pick the existing Google
   Cloud project from 1.1. Analytics is not needed.
2. Project settings → General → **Add app → Web**. Copy `apiKey` and `appId` from the
   config snippet. (`authDomain` is `<project>.firebaseapp.com` and `projectId` is
   the project ID; the script fills both in.) This config is public by design.
3. Authentication → Get started → Sign-in method:
   * enable **Google** (officers sign in with it, see D-021);
   * enable **Anonymous** (the brief's citizen auth; harmless today, because the
     citizen app does not sign in yet).
4. Authentication → Settings → **Authorized domains**: after the first deploy, add the
   web URL that deploy.sh prints (without `https://`) and any custom domain.
   `<project>.web.app` and `<project>.firebaseapp.com` are there already.
5. Storage → **Get started** (production mode, location `asia-south1`). This creates
   the default bucket that `storage.rules` applies to.
6. App Check → register the web app with **reCAPTCHA Enterprise** and keep the site key.
   Turn on **enforcement for Cloud Firestore and Cloud Storage** (no client uses them, so
   nothing breaks). **Do not enforce it for Authentication yet**: the web app does not
   attach App Check tokens yet, so enforcing it would block officer sign-in.

### 1.5 Officer e-mails
Collect the Google account e-mails that may use `/officer` (approve procedures, Form
Studio, counter view, insights). They go into `GOVNAV_OFFICER_EMAILS`, comma-separated.
Only these accounts are accepted, even with a valid Google sign-in.

### 1.6 Tools
The easiest place to run the script is **Cloud Shell** (console → `>_`), which has
`gcloud`, `docker`, `git` and Node already. Elsewhere (Linux, macOS, WSL or Git Bash):

* Google Cloud CLI: <https://cloud.google.com/sdk/docs/install>, then `gcloud auth login`
* Firebase CLI: `npm install -g firebase-tools`, then `firebase login`
* `git clone` the repo and check out the branch to deploy (`main` for judging).

---

## 2. Deploy

```bash
export PROJECT_ID=govnav-devfest                   # your project ID
export GOVNAV_OFFICER_EMAILS="officer1@gmail.com,officer2@gmail.com"
export NEXT_PUBLIC_FIREBASE_API_KEY=AIza...         # from 1.4 step 2 (public)
export NEXT_PUBLIC_FIREBASE_APP_ID=1:123:web:abc    # from 1.4 step 2 (public)
export NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=AIza...      # browser key, optional (public)
# export NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=abc123      # optional, defaults to DEMO_MAP_ID

./scripts/deploy/deploy.sh
```

On the first run the script asks, with hidden input, for the **Gemini API key** and the
**server Places key**. Press Enter to skip either one. You can also export
`GEMINI_API_KEY` / `GOOGLE_MAPS_API_KEY` beforehand in the same shell. The values are
piped to Secret Manager on stdin, never echoed and never written to disk.
`GOVNAV_OFFICER_TOKEN` (the demo access code from D-020) is only read from the
environment, and it is mounted on `govnav-agents` only for a run where
`GOVNAV_OFFICER_TOKEN` is set (or `ENABLE_OFFICER_TOKEN=1` is passed to reuse the stored
value). Leave both unset in production: because `--set-secrets` replaces the whole set,
a run without them removes the access code from the service even if the
`govnav-officer-token` secret still exists. To drop the stored value as well, run
`gcloud secrets delete govnav-officer-token` yourself.

What the script does, in order:

1. Checks `gcloud` sign-in and the project.
2. Enables Cloud Run, Artifact Registry, Cloud Build, Secret Manager, IAM, Firestore,
   Firebase, Firebase Rules, Firebase Storage, Identity Toolkit, App Check and Storage.
3. Creates the Artifact Registry Docker repository `govnav` in `asia-south1`.
4. Creates the Firestore `(default)` database in native mode in `asia-south1`, unless
   it exists. **The location cannot be changed later.** Pass `CREATE_FIRESTORE=0` to
   skip this step.
5. Creates two runtime service accounts: `govnav-agents-run` (granted
   `roles/datastore.user`, plus access to each secret) and `govnav-web-run` (no roles).
   It grants Cloud Build's default service account push rights to Artifact Registry.
6. Creates the secrets `govnav-gemini-api-key`, `govnav-google-maps-api-key` and
   `govnav-officer-token`, but only those you give a value for. The officer token is
   mounted only when `GOVNAV_OFFICER_TOKEN` or `ENABLE_OFFICER_TOKEN=1` is set.
7. Builds the agent image with Cloud Build and deploys `govnav-agents`: 1 vCPU, 2 GiB
   (enough for PyMuPDF rendering, the embedding index and ADK), concurrency 40,
   `--cpu-boost`, min instances 0, max instances 1, secrets mounted with
   `--set-secrets`, and CORS limited to the web origins.
8. Builds the web image with `NEXT_PUBLIC_AGENT_API_URL` set to the agent URL (it is
   inlined at build time) and deploys `govnav-web` (512 MiB, 0–3 instances).
9. Widens the agent CORS list to the web service's real URL if it changed, runs a smoke
   test, and prints both URLs.

Useful overrides (environment variables, all optional): `REGION`, `AGENTS_MIN_INSTANCES=1`
(keeps one instance warm, use it during judging), `AGENTS_MAX_INSTANCES`, `AGENTS_MEMORY`,
`GOVNAV_LLM_MODE=offline` (force offline even with a key), `EXTRA_CORS_ORIGINS`
(custom domain), `BUILD_WITH=docker` (build locally and push instead of Cloud Build),
`TAG`, `UPDATE_SECRETS=1`. The header of `deploy.sh` documents them all.

### 2.1 Firebase rules (and optional Hosting)

```bash
cp .firebaserc.example .firebaserc     # put your project ID in it; keep it local, do not commit it
firebase deploy --only firestore:rules,firestore:indexes,storage --project "$PROJECT_ID"
```

Optional: a `https://<project>.web.app` address. `firebase.json` rewrites every path to
the `govnav-web` Cloud Run service in `asia-south1`:

```bash
firebase deploy --only hosting --project "$PROJECT_ID"
```

Both `*.web.app` and `*.firebaseapp.com` are already in the agent's CORS list. If the
Hosting deploy says the region is not supported for Cloud Run rewrites, skip Hosting
and share the Cloud Run URL.

### 2.2 Check it
```bash
curl -s "$AGENTS_URL/v1/health"      # {"ok":true,"mode":"gemini","gemini":"vertex",...} (/healthz is reserved on run.app)
curl -s -X POST "$AGENTS_URL/v1/ask" -H 'content-type: application/json' \
  -d '{"message":"How do I get a copy of my birth certificate?","uiLanguage":"en"}'
```
Then, in a browser: ask in Sinhala and in Tamil, open a procedure, fill the Imbulpe
income form and download the PDF, check the offices map, and sign in to `/officer`
with an allow-listed Google account.

### Adding the Gemini key later
```bash
read -r -s -p 'Gemini key: ' GEMINI_API_KEY; echo; export GEMINI_API_KEY
UPDATE_SECRETS=1 ./scripts/deploy/deploy.sh
unset GEMINI_API_KEY
```
Or add the version by hand (`printf '%s' "$KEY" | gcloud secrets versions add govnav-gemini-api-key --data-file=-`)
and re-run `deploy.sh`. Secrets are read when an instance starts, so a new revision is
what picks up the new version. With `GOVNAV_LLM_MODE=auto`, `/healthz` then reports
`"mode":"gemini"`.

---

## 3. What persists, and what does not

Cloud Run instances have an **in-memory, per-instance filesystem**. Anything written to it
is lost on restart, on scale to zero, and on every new revision. It also counts against
the instance's memory.

| Data | Where it lives | Survives a redeploy? |
|---|---|---|
| Reviewed knowledge base: procedures, offices, geography, form maps, official PDFs | `data/` copied into the agent image | Yes. Change it by committing to `data/` and redeploying. |
| Citizens' profiles, saved requests, visit packs | The citizen's own device (IndexedDB) | Never sent to the server |
| NIC/bill photos, filled forms | Processed in memory and streamed back with `no-store` | Never stored |
| Secrets | Secret Manager | Yes |
| Images | Artifact Registry (`govnav/agents`, `govnav/web`, one tag per deploy) | Yes |
| Queue status (counter view), procedure drafts awaiting approval, insights events | Firestore collections `runtime_queue`, `runtime_drafts`, `runtime_insights_events` (`GOVNAV_RUNTIME_BACKEND=firestore`, D-035) | Yes |
| Uploaded circulars behind a draft (the source file an officer reviews) | `GOVNAV_RUNTIME_DIR=/tmp/govnav-runtime` | **No**: per instance; the draft itself survives |
| Retrieval embedding cache | `GOVNAV_INDEX_DIR=/tmp/govnav-index` | **No**: rebuilt at every cold start (with Gemini, that is one batch of embedding calls per cold start) |
| Forms published from Form Studio | `/app/data/forms` inside the running instance | **No**: commit the published `form_map.json` to `data/forms/` and redeploy to keep it |

Queue status, drafts and insights events live in Firestore, so they survive restarts,
scale-to-zero and new revisions. The agent service still defaults to
**`--max-instances 1`**, because draft source files and Form Studio publishes are written
inside the instance. Set `AGENTS_MIN_INSTANCES=1` for the judging window so the embedding
index stays warm and the first question is fast.

**Firestore and Storage today.** Only the agent service uses Firestore, for the runtime
state above, through the server SDK under its own service account (`roles/datastore.user`),
which rules do not apply to. No browser client reads or writes Firestore or Storage, and
`firestore.rules` and `storage.rules` deny everything. `firestore.indexes.json`
is empty: retrieval is an in-memory hybrid index, and no code calls Firestore
`find_nearest` yet. When a Firestore knowledge-base backend lands, add its vector index
(768 dimensions, `gemini-embedding-001`) to `firestore.indexes.json` and seed it from
`LocalKnowledgeBase`. There is no seed script yet, so there is nothing to seed today.

---

## 4. Costs (rough, asia-south1)

* **Cloud Run**: the monthly free tier (requests, vCPU-seconds and GiB-seconds) covers
  judging traffic with min instances 0. `AGENTS_MIN_INSTANCES=1` at 1 vCPU / 2 GiB keeps
  an idle instance billed around the clock. That is in the order of USD 10–20 a month,
  so turn it back to 0 after judging (`AGENTS_MIN_INSTANCES=0 ./scripts/deploy/deploy.sh`,
  or `gcloud run services update govnav-agents --min-instances 0 --region asia-south1`).
* **Cloud Build**: builds run on `E2_HIGHCPU_8` (Next.js needs the memory), which is
  outside the free build-minutes tier. A full deploy is about 10 build-minutes, roughly
  USD 0.2.
* **Artifact Registry**: about 230 MB (agents, compressed) plus 85 MB (web) per deploy.
  0.5 GB is free, then about USD 0.10 per GB-month. Delete old tags now and then.
* **Secret Manager, Firestore, Firebase Auth, App Check**: within free tiers at this scale.
* **Gemini**: billed to the DevFest credits. Offline mode costs nothing.
* **Maps**: the monthly Maps credit covers demo use. Keep both keys restricted.

---

## 5. Rollback

Every deploy creates a new revision and a uniquely tagged image, so rolling back is
instant:

```bash
gcloud run revisions list --service govnav-agents --region asia-south1
gcloud run services update-traffic govnav-agents --region asia-south1 --to-revisions govnav-agents-00007-abc=100
# same for govnav-web
```

You can also redeploy a known-good image tag:
`gcloud run deploy govnav-web --image asia-south1-docker.pkg.dev/$PROJECT_ID/govnav/web:<tag> --region asia-south1`.
The web image has the agent URL built in. That URL stays the same across agent
revisions, so the two services can be rolled back independently. To take the app
offline quickly, run `gcloud run services update-traffic ... --to-revisions <rev>=0`, or
remove `allUsers` from the invoker role.

---

## 6. Run the production images locally

```bash
docker build -f services/agents/Dockerfile -t govnav-agents:local .
docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_AGENT_API_URL=http://localhost:18080 -t govnav-web:local .

docker network create govnav
docker run --rm -d --name govnav-agents --network govnav -p 18080:8080 \
  -e GOVNAV_LLM_MODE=offline -e GOVNAV_CORS_ORIGINS=http://localhost:13000 govnav-agents:local
docker run --rm -d --name govnav-web --network govnav -p 13000:8080 \
  -e AGENT_API_URL=http://govnav-agents:8080 govnav-web:local
# open http://localhost:13000, then:
docker rm -f govnav-web govnav-agents && docker network rm govnav
```

The browser calls the agent on `http://localhost:18080` (the build arg). Server-rendered
pages such as `/procedures/<id>` call it on `AGENT_API_URL` over the Docker network
instead. Without that variable they return 500, because `localhost` inside the web
container is not the agent.

Both images run as non-root users and listen on `$PORT` (default 8080). They contain no
`.env`, `.git`, host `node_modules`, `.runtime` or `.index`. `.dockerignore` keeps all of
these out of the build context.

## 7. Troubleshooting

* **`allUsers` cannot be added / 403 on the URL**: an organisation policy (domain
  restricted sharing) blocks public services. Use a project outside the organisation, or
  ask the org admin for an exception.
* **Officer sign-in popup closes with `auth/unauthorized-domain`**: add the web host to
  Firebase Authentication → Authorized domains (1.4 step 4).
* **Browser shows CORS errors**: the page origin is not in `GOVNAV_CORS_ORIGINS`. Re-run
  the script with `EXTRA_CORS_ORIGINS=https://your.domain`.
* **Cloud Build `PERMISSION_DENIED` pushing the image**: re-run with `GRANT_BUILD_ROLES=1`
  (the default), or grant `roles/artifactregistry.writer` to the build service account.
* **Logs**: `gcloud run services logs read govnav-agents --region asia-south1 --limit 100`.

## 8. CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to `develop` and
`main`. It needs no secrets: everything runs with `GOVNAV_LLM_MODE=offline`.

| Job | What it checks |
|---|---|
| `web` | `pnpm lint`, `pnpm typecheck`, `pnpm --filter @govnav/web test`, production `next build` |
| `agents` | `ruff check`, `ruff format --check`, `mypy src`, `pytest` |
| `evals` | `pnpm evals --mode offline`; `evals/REPORT.md` and `evals/results-offline.json` are uploaded as the `evals-report` artifact |
| `docker` | builds both images (no push) and smoke-tests them: agent `/healthz`, one `/v1/ask` answer and one filled PDF; web `/` and `/offices` |

CI never deploys. Deploys stay a deliberate `scripts/deploy/deploy.sh` run by a team
member with access to the project.

## 9. Known gaps before a public launch

These are outside the deploy scripts and are tracked for the feature owners:

* **Rate limiting behind Cloud Run.** `api/security.py` keys the per-client limiter on
  the left-most `X-Forwarded-For` entry, which the client can set, so one client can
  dodge the limit by sending its own header. On a `run.app` URL the trustworthy entry
  is the one Google's front end appends (the right-most); behind a load balancer it
  is the second from the right.
* **Runtime state is per instance** (section 3). Queue status, drafts, insights events
  and Form Studio publishes need the Firestore-backed stores before `--max-instances`
  can go above 1.
* **No Firestore knowledge-base backend yet.** `GOVNAV_KB_BACKEND` must stay `local`;
  Form Studio publishing answers 501 with any other value.
