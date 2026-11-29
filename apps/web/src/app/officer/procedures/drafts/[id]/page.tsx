import type { Metadata } from "next";
import { DraftEditor } from "@/components/editor/draft-editor";

export const metadata: Metadata = { title: "Procedure draft", robots: { index: false } };

/** /officer/procedures/drafts/<draftId>: review a drafted record against its source. */
export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DraftEditor id={id} />;
}
