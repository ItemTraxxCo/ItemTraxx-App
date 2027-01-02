import { getLegalDocument } from "../legal/documents";
import { parseAcceptLegalDocumentRequest } from "../../supabase/functions/_shared/legalAcceptance";
import { substituteTokens } from "../legal/legalTokens";
import { loadLegalMarkdown } from "../legal/sources";
import { withTimeout } from "./asyncUtils";
import { invokeEdgeFunction } from "./edgeFunctionClient";

const slugs = {
  terms_of_service: "terms",
  privacy_policy: "privacy",
  student_privacy_notice: "student-privacy",
  dpa: "dpa",
} as const;

export type LegalDocumentType = keyof typeof slugs;
export type PendingLegalDocument = {
  document_type: LegalDocumentType;
  document_version: string;
  document_hash: string;
  url_path: string;
  effective_at: string;
};

export type LegalSession = {
  expected_profile_id: string | null;
  expected_workspace_id: string | null;
  expected_role: "workspace_admin" | "individual_account";
};

export type Signatory = { full_name: string; work_email: string; authorized: true };
type LegalAcceptanceReceipt = { accepted_at: string; already_accepted: boolean };
export class RecheckAcceptance extends Error {}

// A stale app bundle must never offer a different document under the registry hash.
async function verifyDocument(doc: PendingLegalDocument) {
  const meta = getLegalDocument(slugs[doc?.document_type]);
  if (!meta || meta.path !== doc.url_path || !parseAcceptLegalDocumentRequest(doc) ||
      !Number.isFinite(Date.parse(doc.effective_at))) {
    throw new Error("Invalid legal document status.");
  }
  const missing = new Set<string>();
  const source = substituteTokens(await loadLegalMarkdown(meta), missing);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  if (missing.size || hash !== doc.document_hash) {
    throw new Error("The published documents have changed. Reload this page to review them.");
  }
  return { ...doc, title: meta.title };
}

export const fetchPendingLegalDocuments = async (session: LegalSession) => {
  const result = await invokeEdgeFunction<{ ok?: boolean; data?: { pending?: PendingLegalDocument[] } }>(
    "legal-acceptance",
    { method: "POST", body: { action: "status", ...session } },
  );
  const pending = result.data?.data?.pending;
  if (!result.ok || result.data?.ok === false || !Array.isArray(pending)) {
    throw new Error(result.error || "Unable to check your agreement status.");
  }
  if (new Set(pending.map(doc => doc?.document_type)).size !== pending.length ||
      (session.expected_role === "individual_account" && pending.some(doc => doc?.document_type !== "terms_of_service"))) {
    throw new Error("Invalid legal document status.");
  }
  return withTimeout(Promise.all(pending.map(verifyDocument)), 15000,
    "The documents took too long to load. Reload the page to try again.");
};

export const acceptLegalDocuments = async (
  session: LegalSession,
  pending: PendingLegalDocument[],
  signatory?: Signatory,
): Promise<LegalAcceptanceReceipt> => {
  const result = await invokeEdgeFunction<{ data?: LegalAcceptanceReceipt }>("legal-acceptance", {
    method: "POST",
    body: {
      action: "accept",
      ...session,
      documents: pending.map(({ document_type, document_version, document_hash }) =>
        ({ document_type, document_version, document_hash })),
      ...(session.expected_role === "workspace_admin" && signatory ? { signatory } : {}),
    },
  });
  const receipt = result.data?.data;
  // A concurrent tab, a new version or a lost response can leave the client
  // unsure which agreements are still pending. Never replay the write.
  if (result.status === 409 || result.status === 0 || (result.ok && !receipt?.accepted_at)) {
    throw new RecheckAcceptance(result.status === 409
      ? "The agreement changed. Review the current documents before accepting."
      : "We couldn’t confirm your acceptance. Please try again.");
  }
  if (!result.ok || !receipt?.accepted_at) {
    throw new Error(result.error || "Unable to record your acceptance. Please try again.");
  }
  return receipt;
};
