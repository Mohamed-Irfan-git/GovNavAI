/**
 * Officer API calls the Counter view makes. Both go through useOfficer().request, which attaches
 * the officer's auth and throws ApiError (404 when the other feature is not deployed yet).
 *
 * Privacy: only the anonymous outcome leaves the browser. The decoded Visit pack (which may hold the
 * citizen's name) is never sent.
 */
import type { FirstVisitReason, Office, QueueStatus, VisitFeedback } from "@govnav/shared";
import type { QrPayload } from "@/lib/visit-pack";

export type OfficerRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

/** PUT /v1/officer/offices/{id}/queue (offices feature). Returns the updated office record. */
export function setQueueStatus(request: OfficerRequest, officeId: string, status: QueueStatus): Promise<Office> {
  return request<Office>(`/v1/officer/offices/${encodeURIComponent(officeId)}/queue`, {
    method: "PUT",
    body: JSON.stringify({ status }),
  });
}

/**
 * Builds the anonymous outcome. Built from an explicit allow-list of fields so nothing else from the
 * payload (name, ticked documents, form progress) can slip into the request.
 */
export function visitFeedback(
  payload: Pick<QrPayload, "p" | "l">,
  success: boolean,
  reason: FirstVisitReason | null,
  officeId: string | null,
): VisitFeedback {
  return {
    procedureId: payload.p,
    success,
    reason: success ? null : reason,
    language: payload.l,
    officeId: officeId ?? null,
  };
}

/** POST /v1/officer/feedback/visit (insights feature). */
export function recordVisit(request: OfficerRequest, body: VisitFeedback): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/v1/officer/feedback/visit", { method: "POST", body: JSON.stringify(body) });
}
