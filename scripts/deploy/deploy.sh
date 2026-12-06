#!/usr/bin/env bash
# GovNavAI: deploy the ADK agent service and the web app to Cloud Run.
#
#   PROJECT_ID=my-govnav-project ./scripts/deploy/deploy.sh
#
# Idempotent: every step checks what already exists, so re-running it ships a new
# revision of both services and changes nothing else. Read docs/DEPLOY.md first.
#
# Secrets (GEMINI_API_KEY, GOOGLE_MAPS_API_KEY, GOVNAV_OFFICER_TOKEN) go to Secret
# Manager and reach Cloud Run as --set-secrets references. They are taken from the
# environment or typed at a hidden prompt, piped straight to gcloud on stdin, and never
# echoed, logged, written to disk or baked into an image.
#
# Environment (all optional except PROJECT_ID):
#   PROJECT_ID                 Google Cloud project id (required)
#   REGION                     Cloud Run / Artifact Registry / Firestore region [asia-south1]
#   AR_REPO                    Artifact Registry repository                     [govnav]
#   AGENTS_SERVICE / WEB_SERVICE  Cloud Run service names          [govnav-agents / govnav-web]
#   TAG                        image tag                         [<git sha>-<UTC timestamp>]
#   BUILD_WITH                 cloudbuild | docker (local docker build + push)  [cloudbuild]
#   AGENTS_MIN_INSTANCES       0 = scale to zero; 1 = warm during judging        [0]
#   AGENTS_MAX_INSTANCES       runtime state is per instance, see DEPLOY.md      [1]
#   AGENTS_MEMORY / AGENTS_CPU                                                  [2Gi / 1]
#   WEB_MIN_INSTANCES / WEB_MAX_INSTANCES                                       [0 / 3]
#   GOVNAV_LLM_MODE            auto | gemini | offline                          [auto]
#   GOVNAV_GEMINI_VERTEX       1 = Gemini through Vertex AI as the service account,
#                              billed to the project; 0 = Gemini API key only   [1]
#   GOVNAV_VERTEX_LOCATION     Vertex AI location for Gemini models             [global]
#   GOVNAV_MODEL_FLASH         override the Flash model id (default in llm/models.py)
#   GOVNAV_RUNTIME_BACKEND     firestore | local: where queue status, drafts and
#                              insights events are kept                      [firestore]
#   GOVNAV_MODEL_ARMOR_TEMPLATE  Model Armor template screening citizen messages;
#                              created if missing; empty = no screening [govnav-citizen-input]
#   GOVNAV_MODEL_ARMOR_LOCATION  Model Armor region                           [REGION]
#   GOVNAV_OFFICER_EMAILS      comma-separated Google accounts allowed in /officer
#   FIREBASE_PROJECT_ID        Firebase project for officer sign-in          [PROJECT_ID]
#   NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_APP_ID,
#   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN [<FIREBASE_PROJECT_ID>.firebaseapp.com]
#                              Firebase web config (public by design)
#   NEXT_PUBLIC_GOOGLE_MAPS_API_KEY  browser Maps key, HTTP-referrer restricted (public)
#   NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID   Maps map id for advanced markers        [DEMO_MAP_ID]
#   EXTRA_CORS_ORIGINS         more comma-separated origins (e.g. a custom domain)
#   CREATE_FIRESTORE           1 = create the (default) Firestore database if missing [1]
#   GRANT_BUILD_ROLES          1 = grant Cloud Build's service account push rights  [1]
#   UPDATE_SECRETS             1 = add a new secret version when a value is given [0]
#   GEMINI_API_KEY, GOOGLE_MAPS_API_KEY, GOVNAV_OFFICER_TOKEN
#                              secret values; prompted for (hidden) when unset and
#                              the secret does not exist yet. Empty = skip.
#   ENABLE_OFFICER_TOKEN       1 = keep mounting an existing govnav-officer-token
#                              without passing GOVNAV_OFFICER_TOKEN again      [0]
#                              (the demo access code is mounted only when
#                              GOVNAV_OFFICER_TOKEN is set or this is 1; otherwise
#                              it is left out of --set-secrets, which turns it off)
set -euo pipefail

# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
PROJECT_ID="${PROJECT_ID:?set PROJECT_ID to your Google Cloud project id}"
REGION="${REGION:-asia-south1}"
AR_REPO="${AR_REPO:-govnav}"
AGENTS_SERVICE="${AGENTS_SERVICE:-govnav-agents}"
WEB_SERVICE="${WEB_SERVICE:-govnav-web}"
BUILD_WITH="${BUILD_WITH:-cloudbuild}"
AGENTS_MIN_INSTANCES="${AGENTS_MIN_INSTANCES:-0}"
AGENTS_MAX_INSTANCES="${AGENTS_MAX_INSTANCES:-1}"
AGENTS_MEMORY="${AGENTS_MEMORY:-2Gi}"
AGENTS_CPU="${AGENTS_CPU:-1}"
WEB_MIN_INSTANCES="${WEB_MIN_INSTANCES:-0}"
WEB_MAX_INSTANCES="${WEB_MAX_INSTANCES:-3}"
LLM_MODE="${GOVNAV_LLM_MODE:-auto}"
GEMINI_VERTEX="${GOVNAV_GEMINI_VERTEX:-1}"
VERTEX_LOCATION="${GOVNAV_VERTEX_LOCATION:-global}"
RUNTIME_BACKEND="${GOVNAV_RUNTIME_BACKEND:-firestore}"
MODEL_ARMOR_TEMPLATE="${GOVNAV_MODEL_ARMOR_TEMPLATE-govnav-citizen-input}"
MODEL_ARMOR_LOCATION="${GOVNAV_MODEL_ARMOR_LOCATION:-$REGION}"
OFFICER_EMAILS="${GOVNAV_OFFICER_EMAILS:-}"
FIREBASE_PROJECT="${FIREBASE_PROJECT_ID:-$PROJECT_ID}"
FIREBASE_API_KEY="${NEXT_PUBLIC_FIREBASE_API_KEY:-}"
FIREBASE_APP_ID="${NEXT_PUBLIC_FIREBASE_APP_ID:-}"
FIREBASE_AUTH_DOMAIN="${NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:-${FIREBASE_PROJECT}.firebaseapp.com}"
MAPS_BROWSER_KEY="${NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:-}"
MAPS_MAP_ID="${NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID:-DEMO_MAP_ID}"
EXTRA_CORS_ORIGINS="${EXTRA_CORS_ORIGINS:-}"
CREATE_FIRESTORE="${CREATE_FIRESTORE:-1}"
GRANT_BUILD_ROLES="${GRANT_BUILD_ROLES:-1}"
UPDATE_SECRETS="${UPDATE_SECRETS:-0}"

AGENTS_SA_NAME="govnav-agents-run"
WEB_SA_NAME="govnav-web-run"
AGENTS_SA="${AGENTS_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
WEB_SA="${WEB_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

# Secret Manager name | env var the service reads | prompt text
SECRETS=(
  "govnav-gemini-api-key|GEMINI_API_KEY|Gemini API key (Google AI Studio)"
  "govnav-google-maps-api-key|GOOGLE_MAPS_API_KEY|server-side Places API key"
  "govnav-officer-token|GOVNAV_OFFICER_TOKEN|demo officer access code (leave empty in production)"
)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "$REPO_ROOT"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

log() { printf '\n==> %s\n' "$*" >&2; }
info() { printf '    %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

gc() { gcloud --project "$PROJECT_ID" --quiet "$@"; }

# gcloud on Windows (Git Bash) needs C:/... paths, not /tmp/...
native_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

case "$BUILD_WITH" in cloudbuild | docker) ;; *) die "BUILD_WITH must be cloudbuild or docker" ;; esac
case "$LLM_MODE" in auto | gemini | offline) ;; *) die "GOVNAV_LLM_MODE must be auto, gemini or offline" ;; esac

if [[ -z "${TAG:-}" ]]; then
  sha="$(git rev-parse --short=12 HEAD 2>/dev/null || echo nogit)"
  if [[ -n "$(git status --porcelain 2>/dev/null || true)" ]]; then sha="${sha}-dirty"; fi
  TAG="${sha}-$(date -u +%Y%m%d%H%M%S)"
fi
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}"
AGENTS_IMAGE="${REGISTRY}/agents:${TAG}"
WEB_IMAGE="${REGISTRY}/web:${TAG}"

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# Every URL a browser may use to reach a Cloud Run service: its status URL (empty
# before the first deploy) and its deterministic
# https://<service>-<project number>.<region>.run.app URL.
service_urls() {
  local service="$1" status_url
  status_url="$(gc run services describe "$service" --region "$REGION" --format='value(status.url)' 2>/dev/null || true)"
  printf '%s,https://%s-%s.%s.run.app' "$status_url" "$service" "$PROJECT_NUMBER" "$REGION"
}

# Comma-separated list with blanks and duplicates removed, order kept.
dedupe_csv() {
  printf '%s' "$1" | tr ',' '\n' | sed 's/[[:space:]]//g; s#/$##' | awk 'NF && !seen[$0]++' | paste -sd, -
}

secret_exists() { gc secrets describe "$1" >/dev/null 2>&1; }

# Create the secret (or add a version when UPDATE_SECRETS=1) from an env var or a
# hidden prompt. The value only ever travels on gcloud's stdin.
ensure_secret() {
  local name="$1" env_name="$2" prompt="$3" value=""
  value="${!env_name:-}"
  if secret_exists "$name"; then
    if [[ "$UPDATE_SECRETS" == "1" && -n "$value" ]]; then
      printf '%s' "$value" | gc secrets versions add "$name" --data-file=- >/dev/null
      info "$name: new version added"
    else
      info "$name: exists, kept"
    fi
    return 0
  fi
  if [[ -z "$value" && -t 0 && "$env_name" != "GOVNAV_OFFICER_TOKEN" ]]; then
    read -r -s -p "    ${prompt} for ${env_name} (Enter to skip): " value
    printf '\n' >&2
  fi
  if [[ -z "$value" ]]; then
    info "$name: skipped (no value)"
    return 0
  fi
  printf '%s' "$value" | gc secrets create "$name" --replication-policy=automatic \
    --labels=app=govnav --data-file=- >/dev/null
  info "$name: created"
}

ensure_sa() {
  local name="$1" display="$2"
  if ! gc iam service-accounts describe "${name}@${PROJECT_ID}.iam.gserviceaccount.com" >/dev/null 2>&1; then
    gc iam service-accounts create "$name" --display-name="$display" >/dev/null
    info "service account $name: created"
  else
    info "service account $name: exists"
  fi
}

build_image() {
  local dockerfile="$1" image="$2" agent_url="${3:-http://localhost:8787}"
  if [[ "$BUILD_WITH" == "docker" ]]; then
    DOCKER_BUILDKIT=1 docker build -f "$dockerfile" -t "$image" \
      --build-arg "NEXT_PUBLIC_AGENT_API_URL=${agent_url}" \
      --build-arg "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=${MAPS_BROWSER_KEY}" \
      --build-arg "NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=${MAPS_MAP_ID}" \
      --build-arg "NEXT_PUBLIC_FIREBASE_API_KEY=${FIREBASE_API_KEY}" \
      --build-arg "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=${FIREBASE_AUTH_DOMAIN}" \
      --build-arg "NEXT_PUBLIC_FIREBASE_PROJECT_ID=${FIREBASE_PROJECT}" \
      --build-arg "NEXT_PUBLIC_FIREBASE_APP_ID=${FIREBASE_APP_ID}" \
      --label "org.opencontainers.image.revision=${TAG}" .
    docker push "$image"
  else
    # "^@^" makes "@" the separator, so values may contain commas.
    gc builds submit . \
      --config infra/cloudbuild/image.yaml \
      --ignore-file infra/cloudbuild/.gcloudignore \
      --substitutions "^@^_DOCKERFILE=${dockerfile}@_IMAGE=${image}@_REVISION=${TAG}@_NEXT_PUBLIC_AGENT_API_URL=${agent_url}@_NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=${MAPS_BROWSER_KEY}@_NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=${MAPS_MAP_ID}@_NEXT_PUBLIC_FIREBASE_API_KEY=${FIREBASE_API_KEY}@_NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=${FIREBASE_AUTH_DOMAIN}@_NEXT_PUBLIC_FIREBASE_PROJECT_ID=${FIREBASE_PROJECT}@_NEXT_PUBLIC_FIREBASE_APP_ID=${FIREBASE_APP_ID}"
  fi
}

# YAML-quote a value for an --env-vars-file.
yaml_quote() {
  local q="'"
  printf "'%s'" "${1//"$q"/"$q$q"}"
}

write_agents_env() {
  local file="$1" cors="$2"
  {
    printf 'GOVNAV_LLM_MODE: %s\n' "$(yaml_quote "$LLM_MODE")"
    printf 'GOVNAV_GEMINI_VERTEX: %s\n' "$(yaml_quote "$GEMINI_VERTEX")"
    printf 'GOVNAV_VERTEX_LOCATION: %s\n' "$(yaml_quote "$VERTEX_LOCATION")"
    # Embeddings are regional: next to Cloud Run they answer ~4x faster (D-037).
    printf 'GOVNAV_VERTEX_EMBEDDING_LOCATION: %s\n' "$(yaml_quote "$REGION")"
    # A model override (e.g. a faster Flash) must survive redeploys: --env-vars-file replaces all.
    if [[ -n "${GOVNAV_MODEL_FLASH:-}" ]]; then
      printf 'GOVNAV_MODEL_FLASH: %s\n' "$(yaml_quote "$GOVNAV_MODEL_FLASH")"
    fi
    printf 'GOVNAV_KB_BACKEND: %s\n' "'local'"
    printf 'GOVNAV_CORS_ORIGINS: %s\n' "$(yaml_quote "$cors")"
    printf 'GOVNAV_RUNTIME_BACKEND: %s\n' "$(yaml_quote "$RUNTIME_BACKEND")"
    printf 'GOVNAV_MODEL_ARMOR_TEMPLATE: %s\n' "$(yaml_quote "$MODEL_ARMOR_TEMPLATE")"
    printf 'GOVNAV_MODEL_ARMOR_LOCATION: %s\n' "$(yaml_quote "$MODEL_ARMOR_LOCATION")"
    printf 'GOVNAV_RUNTIME_DIR: %s\n' "'/tmp/govnav-runtime'"
    printf 'GOVNAV_INDEX_DIR: %s\n' "'/tmp/govnav-index'"
    printf 'GOOGLE_CLOUD_PROJECT: %s\n' "$(yaml_quote "$PROJECT_ID")"
    printf 'GOOGLE_CLOUD_LOCATION: %s\n' "$(yaml_quote "$REGION")"
    printf 'FIREBASE_PROJECT_ID: %s\n' "$(yaml_quote "$FIREBASE_PROJECT")"
    printf 'GOVNAV_OFFICER_EMAILS: %s\n' "$(yaml_quote "$OFFICER_EMAILS")"
  } >"$file"
}

# ---------------------------------------------------------------------------
# 0. Preflight
# ---------------------------------------------------------------------------
log "Preflight"
command -v gcloud >/dev/null || die "gcloud CLI not found (https://cloud.google.com/sdk/docs/install)"
[[ "$BUILD_WITH" == "cloudbuild" ]] || command -v docker >/dev/null || die "docker not found"
account="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | head -n1 || true)"
[[ -n "$account" ]] || die "not signed in: run 'gcloud auth login'"
PROJECT_NUMBER="$(gc projects describe "$PROJECT_ID" --format='value(projectNumber)')" \
  || die "project $PROJECT_ID not found or not accessible"
info "account $account, project $PROJECT_ID ($PROJECT_NUMBER), region $REGION, tag $TAG"

# ---------------------------------------------------------------------------
# 1. APIs
# ---------------------------------------------------------------------------
log "Enabling APIs"
gc services enable \
  run.googleapis.com \
  aiplatform.googleapis.com \
  modelarmor.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com \
  iam.googleapis.com \
  firestore.googleapis.com \
  firebase.googleapis.com \
  firebaserules.googleapis.com \
  firebasestorage.googleapis.com \
  identitytoolkit.googleapis.com \
  firebaseappcheck.googleapis.com \
  storage.googleapis.com

# ---------------------------------------------------------------------------
# 2. Artifact Registry, Firestore, service accounts
# ---------------------------------------------------------------------------
log "Artifact Registry repository ${AR_REPO} (${REGION})"
if ! gc artifacts repositories describe "$AR_REPO" --location "$REGION" >/dev/null 2>&1; then
  gc artifacts repositories create "$AR_REPO" --location "$REGION" \
    --repository-format=docker --description="GovNavAI container images" >/dev/null
  info "created"
else
  info "exists"
fi

if [[ "$CREATE_FIRESTORE" == "1" ]]; then
  log "Firestore (default) database"
  if ! gc firestore databases describe --database='(default)' >/dev/null 2>&1; then
    # The location is permanent. It matches REGION so data stays next to Cloud Run.
    gc firestore databases create --database='(default)' --location="$REGION" --type=firestore-native >/dev/null
    info "created in $REGION (native mode)"
  else
    info "exists"
  fi
fi

log "Service accounts"
ensure_sa "$AGENTS_SA_NAME" "GovNavAI agent service (Cloud Run)"
ensure_sa "$WEB_SA_NAME" "GovNavAI web app (Cloud Run)"
# The agent service is the only Firestore client (Admin access, rules do not apply).
gc projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${AGENTS_SA}" --role=roles/datastore.user --condition=None >/dev/null
info "${AGENTS_SA_NAME}: roles/datastore.user"
if [[ "$GEMINI_VERTEX" == "1" ]]; then
  # Gemini through Vertex AI as this service account: no key in the service (D-034).
  gc projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${AGENTS_SA}" --role=roles/aiplatform.user --condition=None >/dev/null
  info "${AGENTS_SA_NAME}: roles/aiplatform.user (Gemini on Vertex AI, ${VERTEX_LOCATION})"
fi

if [[ -n "$MODEL_ARMOR_TEMPLATE" ]]; then
  # Model Armor screens citizen messages before Gemini sees them (D-036). Sensitive-data
  # filters stay off: citizens legitimately type NIC numbers and addresses. The malicious
  # URI filter is not offered in asia-south1.
  log "Model Armor template ${MODEL_ARMOR_TEMPLATE} (${MODEL_ARMOR_LOCATION})"
  ma_url="https://modelarmor.${MODEL_ARMOR_LOCATION}.rep.googleapis.com/v1/projects/${PROJECT_ID}/locations/${MODEL_ARMOR_LOCATION}/templates"
  ma_token="$(gcloud auth print-access-token)"
  if curl -fsS -o /dev/null -H "Authorization: Bearer ${ma_token}" "${ma_url}/${MODEL_ARMOR_TEMPLATE}" 2>/dev/null; then
    info "exists"
  else
    rai() { printf '{"filterType":"%s","confidenceLevel":"MEDIUM_AND_ABOVE"}' "$1"; }
    ma_body="{\"filterConfig\":{\"raiSettings\":{\"raiFilters\":[$(rai HATE_SPEECH),$(rai HARASSMENT),$(rai SEXUALLY_EXPLICIT),$(rai DANGEROUS)]},\"piAndJailbreakFilterSettings\":{\"filterEnforcement\":\"ENABLED\",\"confidenceLevel\":\"MEDIUM_AND_ABOVE\"}}}"
    curl -fsS -o /dev/null -X POST -H "Authorization: Bearer ${ma_token}" -H "content-type: application/json" \
      "${ma_url}?templateId=${MODEL_ARMOR_TEMPLATE}" -d "$ma_body" || die "could not create the Model Armor template"
    info "created"
  fi
  unset ma_token
  gc projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${AGENTS_SA}" --role=roles/modelarmor.user --condition=None >/dev/null
  info "${AGENTS_SA_NAME}: roles/modelarmor.user"
fi

if [[ "$BUILD_WITH" == "cloudbuild" && "$GRANT_BUILD_ROLES" == "1" ]]; then
  # New projects run Cloud Build as the Compute Engine default service account,
  # which may lack these roles when the org disables automatic Editor grants.
  build_sa="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
  for role in roles/artifactregistry.writer roles/logging.logWriter roles/storage.objectViewer; do
    gc projects add-iam-policy-binding "$PROJECT_ID" \
      --member="serviceAccount:${build_sa}" --role="$role" --condition=None >/dev/null
  done
  info "Cloud Build (${build_sa}): artifactregistry.writer, logging.logWriter, storage.objectViewer"
fi
if [[ "$BUILD_WITH" == "docker" ]]; then
  gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet >/dev/null
fi

# ---------------------------------------------------------------------------
# 3. Secrets
# ---------------------------------------------------------------------------
log "Secret Manager"
SET_SECRETS=()
for row in "${SECRETS[@]}"; do
  IFS='|' read -r secret_name env_name prompt <<<"$row"
  if [[ "$env_name" == "GOVNAV_OFFICER_TOKEN" && -z "${GOVNAV_OFFICER_TOKEN:-}" \
        &&"${ENABLE_OFFICER_TOKEN:-0}" != "1" ]]; then
    # --set-secrets replaces the whole set, so leaving it out turns the code off.
    info "$secret_name: not mounted (set GOVNAV_OFFICER_TOKEN or ENABLE_OFFICER_TOKEN=1)"
    continue
  fi
  ensure_secret "$secret_name" "$env_name" "$prompt"
  if secret_exists "$secret_name"; then
    gc secrets add-iam-policy-binding "$secret_name" \
      --member="serviceAccount:${AGENTS_SA}" --role=roles/secretmanager.secretAccessor >/dev/null
    SET_SECRETS+=("${env_name}=${secret_name}:latest")
  fi
done
if [[ ${#SET_SECRETS[@]} -gt 0 ]]; then
  SECRET_FLAGS=(--set-secrets "$(IFS=,; printf '%s' "${SET_SECRETS[*]}")")
  info "mounted as env: $(printf '%s ' "${SET_SECRETS[@]%%=*}")"
else
  SECRET_FLAGS=(--clear-secrets)
  info "no secrets: the agent service runs in offline mode"
fi

# ---------------------------------------------------------------------------
# 4. Agent service
# ---------------------------------------------------------------------------
cors_origins() {
  local web_urls
  web_urls="$(service_urls "$WEB_SERVICE")"
  dedupe_csv "${web_urls},https://${FIREBASE_PROJECT}.web.app,https://${FIREBASE_PROJECT}.firebaseapp.com,${EXTRA_CORS_ORIGINS}"
}

log "Building agent image ${AGENTS_IMAGE}"
build_image services/agents/Dockerfile "$AGENTS_IMAGE"

log "Deploying ${AGENTS_SERVICE}"
CORS="$(cors_origins)"
write_agents_env "${WORK_DIR}/agents-env.yaml" "$CORS"
gc run deploy "$AGENTS_SERVICE" \
  --image "$AGENTS_IMAGE" \
  --region "$REGION" \
  --service-account "$AGENTS_SA" \
  --allow-unauthenticated \
  --port 8080 \
  --cpu "$AGENTS_CPU" \
  --memory "$AGENTS_MEMORY" \
  --cpu-boost \
  --execution-environment gen2 \
  --concurrency 40 \
  --timeout 300 \
  --min-instances "$AGENTS_MIN_INSTANCES" \
  --max-instances "$AGENTS_MAX_INSTANCES" \
  --env-vars-file "$(native_path "${WORK_DIR}/agents-env.yaml")" \
  "${SECRET_FLAGS[@]}" \
  --labels app=govnav,component=agents
AGENTS_URL="$(gc run services describe "$AGENTS_SERVICE" --region "$REGION" --format='value(status.url)')"
info "agent service: $AGENTS_URL"

# ---------------------------------------------------------------------------
# 5. Web app (NEXT_PUBLIC_AGENT_API_URL is inlined at build time)
# ---------------------------------------------------------------------------
log "Building web image ${WEB_IMAGE}"
build_image apps/web/Dockerfile "$WEB_IMAGE" "$AGENTS_URL"

log "Deploying ${WEB_SERVICE}"
gc run deploy "$WEB_SERVICE" \
  --image "$WEB_IMAGE" \
  --region "$REGION" \
  --service-account "$WEB_SA" \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 \
  --memory 512Mi \
  --cpu-boost \
  --concurrency 80 \
  --timeout 60 \
  --min-instances "$WEB_MIN_INSTANCES" \
  --max-instances "$WEB_MAX_INSTANCES" \
  --set-env-vars "AGENT_API_URL=${AGENTS_URL}" \
  --labels app=govnav,component=web
WEB_URL="$(gc run services describe "$WEB_SERVICE" --region "$REGION" --format='value(status.url)')"

# On the first deploy the web URL did not exist yet: widen CORS now if it changed.
NEW_CORS="$(cors_origins)"
if [[ "$NEW_CORS" != "$CORS" ]]; then
  log "Updating ${AGENTS_SERVICE} CORS origins"
  write_agents_env "${WORK_DIR}/agents-env.yaml" "$NEW_CORS"
  gc run services update "$AGENTS_SERVICE" --region "$REGION" \
    --env-vars-file "$(native_path "${WORK_DIR}/agents-env.yaml")" >/dev/null
fi

# ---------------------------------------------------------------------------
# 6. Smoke test and summary
# ---------------------------------------------------------------------------
log "Smoke test"
if command -v curl >/dev/null; then
  if curl -fsS --max-time 60 "${AGENTS_URL}/v1/health" >&2; then
    printf '\n' >&2
  else
    info "agent /v1/health failed (see Cloud Run logs)"
  fi
  curl -fsS -o /dev/null --max-time 60 -w "    web / -> HTTP %{http_code}\n" "${WEB_URL}/" >&2 || info "web / failed (see Cloud Run logs)"
fi

cat >&2 <<EOF

GovNavAI is deployed (tag ${TAG}).

  Web app        ${WEB_URL}
  Agent service  ${AGENTS_URL}
  CORS origins   ${NEW_CORS}

Still to do by hand the first time (docs/DEPLOY.md):
  * Firebase console > Authentication > Settings > Authorized domains: add
    $(printf '%s' "${WEB_URL}" | sed 's#https://##') (and any custom domain).
  * Restrict the Maps browser key to ${WEB_URL}/* (HTTP referrers).
  * Rules: firebase deploy --only firestore:rules,firestore:indexes,storage --project ${FIREBASE_PROJECT}
EOF
printf '%s\n%s\n' "$WEB_URL" "$AGENTS_URL"
