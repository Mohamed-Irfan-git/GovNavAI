import type { FormField, FormMap, LocalizedText, PageSize } from "@govnav/shared";
import { agentUrl, ApiError } from "@/lib/api";
import type { useOfficer } from "@/lib/officer-session";

export interface FormDetection {
  title: LocalizedText;
  code: string | null;
  pageCount: number;
  pageSizes: PageSize[];
  fields: FormField[];
}

export interface FormListItem {
  id: string;
  code: string;
  name: LocalizedText;
  procedureIds: string[];
  pageCount: number;
}

/** The signed-in officer session: it adds Google or access-code auth to every call. */
type Session = Pick<ReturnType<typeof useOfficer>, "request">;

export const officerApi = {
  detect: (session: Session, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return session.request<FormDetection>("/v1/officer/forms/detect", { method: "POST", body });
  },
  validate: (session: Session, form: FormMap) =>
    session.request<{ ok: boolean; errors: { loc: (string | number)[]; msg: string }[] }>("/v1/officer/forms/validate", {
      method: "POST",
      body: JSON.stringify(form),
    }),
  /** The server records the signed-in officer as the approver. */
  publish: (session: Session, form: FormMap, file: File | null) => {
    const body = new FormData();
    body.append("form_map", JSON.stringify(form));
    if (file) body.append("file", file);
    return session.request<{ ok: boolean; formId: string; fields: number }>("/v1/officer/forms/publish", {
      method: "POST",
      body,
    });
  },
  list: async (): Promise<FormListItem[]> => {
    const res = await fetch(agentUrl("/v1/forms"));
    if (!res.ok) return [];
    return ((await res.json()) as { items: FormListItem[] }).items;
  },
  get: async (id: string): Promise<FormMap> => {
    const res = await fetch(agentUrl(`/v1/forms/${encodeURIComponent(id)}`));
    if (!res.ok) throw new ApiError(res.status, "not_found");
    return (await res.json()) as FormMap;
  },
  blankPdf: async (id: string): Promise<ArrayBuffer> => {
    const res = await fetch(agentUrl(`/v1/forms/${encodeURIComponent(id)}/blank.pdf`));
    if (!res.ok) throw new ApiError(res.status, "not_found");
    return res.arrayBuffer();
  },
};
