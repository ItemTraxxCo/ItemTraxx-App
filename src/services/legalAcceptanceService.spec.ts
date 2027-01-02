import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGAL_TOKEN_VALUES } from "../legal/legalTokens";
import { acceptLegalDocuments, fetchPendingLegalDocuments, type LegalSession } from "./legalAcceptanceService";

const mocks = vi.hoisted(() => ({ invokeEdgeFunction: vi.fn() }));
vi.mock("./edgeFunctionClient", () => mocks);

const session: LegalSession = {
  expected_profile_id: "admin", expected_workspace_id: "workspace", expected_role: "workspace_admin",
};
const date = new Date(LEGAL_TOKEN_VALUES.BORROWER_POLICY_EFFECTIVE_DATE! + " UTC").toISOString();
const sql = readFileSync("supabase/migrations/20270101010000_role_aware_legal_acceptance.sql", "utf8");
const documents = (["terms_of_service", "dpa"] as const).map(document_type => {
  const version = date.slice(0, 10);
  const match = sql.match(new RegExp(`\\('${document_type}', '${version}', '([a-f0-9]{64})',\\s*'([^']+)'`));
  return {
    document_type, document_version: version, document_hash: match![1]!,
    url_path: match![2]!, effective_at: date,
  };
});
const success = (data: unknown) => mocks.invokeEdgeFunction.mockResolvedValue({ ok: true, data: { data } });

describe("legalAcceptanceService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("crypto", webcrypto);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("matches the seeded registry to both published, token-resolved documents", async () => {
    success({ pending: documents });
    const pending = await fetchPendingLegalDocuments(session);
    expect(pending.map(doc => doc.title)).toEqual(["Terms of Service", "Data Processing Addendum"]);
    expect(mocks.invokeEdgeFunction).toHaveBeenCalledWith("legal-acceptance", {
      method: "POST", body: { action: "status", ...session },
    });
  });

  it("clears only on an explicit empty list", async () => {
    success({ pending: [] });
    await expect(fetchPendingLegalDocuments(session)).resolves.toEqual([]);
    success({});
    await expect(fetchPendingLegalDocuments(session)).rejects.toThrow();
    mocks.invokeEdgeFunction.mockResolvedValue({ ok: true, data: { ok: false, data: { pending: [] } } });
    await expect(fetchPendingLegalDocuments(session)).rejects.toThrow();
    mocks.invokeEdgeFunction.mockResolvedValue({ ok: false, error: "down" });
    await expect(fetchPendingLegalDocuments(session)).rejects.toThrow("down");
  });

  it("blocks mismatched content and unsafe document links", async () => {
    for (const change of [{ document_hash: "0".repeat(64) }, { url_path: "//example.com" }, { document_version: "v 2" }]) {
      success({ pending: [{ ...documents[0], ...change }] });
      await expect(fetchPendingLegalDocuments(session)).rejects.toThrow();
    }
  });

  it("rejects duplicate documents and organization documents for an individual", async () => {
    success({ pending: [documents[0], documents[0]] });
    await expect(fetchPendingLegalDocuments(session)).rejects.toThrow();
    success({ pending: documents });
    await expect(fetchPendingLegalDocuments({ ...session, expected_role: "individual_account" })).rejects.toThrow();
  });

  it("submits only the document identities and organization signatory", async () => {
    const signatory = { full_name: "Alex Li", work_email: "alex@example.org", authorized: true as const };
    success({ accepted_at: date, already_accepted: false });
    await acceptLegalDocuments(session, documents, signatory);
    expect(mocks.invokeEdgeFunction).toHaveBeenCalledWith("legal-acceptance", {
      method: "POST", body: {
        action: "accept", ...session, signatory,
        documents: documents.map(({document_type, document_version, document_hash}) =>
          ({document_type, document_version, document_hash})),
      },
    });
    await acceptLegalDocuments({ ...session, expected_role: "individual_account" }, documents.slice(0, 1), signatory);
    expect(mocks.invokeEdgeFunction.mock.calls[1]![1].body).not.toHaveProperty("signatory");
  });

  it("rejects a missing receipt or failed write", async () => {
    success({});
    await expect(acceptLegalDocuments(session, documents)).rejects.toThrow();
    mocks.invokeEdgeFunction.mockResolvedValue({ ok: false, error: "stale" });
    await expect(acceptLegalDocuments(session, documents)).rejects.toThrow("stale");
  });
});
