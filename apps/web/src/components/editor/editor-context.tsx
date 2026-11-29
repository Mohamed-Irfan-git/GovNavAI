"use client";

import type { FieldCitation } from "@govnav/shared";
import { createContext, useContext } from "react";
import type { ProcedureRecord, ValidationIssue } from "@/lib/editor";

export interface DraftEditorState {
  record: ProcedureRecord;
  /** The live record this draft revises, or null for a new procedure. */
  live: ProcedureRecord | null;
  citations: FieldCitation[];
  issues: ValidationIssue[];
  readOnly: boolean;
  update: (path: string, value: unknown) => void;
  /**
   * Replace a list (required documents, steps). `mapping` says where each old index went
   * (null = removed), so citations stay on the same item.
   */
  setList: (list: string, items: unknown[], mapping: (oldIndex: number) => number | null) => void;
  /** Show this citation in the source pane (jumps to its page). */
  showCitation: (c: FieldCitation) => void;
}

export const DraftEditorContext = createContext<DraftEditorState | null>(null);

export function useDraftEditor(): DraftEditorState {
  const v = useContext(DraftEditorContext);
  if (!v) throw new Error("useDraftEditor must be used inside <DraftEditorContext.Provider>");
  return v;
}

/** A stable DOM id for a record path, so validation errors can link to their field. */
export function fieldDomId(path: string): string {
  return `field-${path.replace(/[^A-Za-z0-9]+/g, "-")}`;
}
