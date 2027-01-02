import { parseAcceptLegalDocumentRequest, requireSignatoryEmail, requireSignatoryName } from "../_shared/legalAcceptance.ts";
import { asRecord, ValidationError } from "../_shared/validation.ts";
import { callGateway } from "../crypto-broker/gateway.ts";

type Signer = { role: string; workspace_id: string };

export async function prepareLegalRecords(
  body: Record<string, unknown>,
  profile: Signer,
  pending: Record<string, unknown>[],
  gateway: typeof callGateway = callGateway,
) {
  if (!Array.isArray(body.documents) || !body.documents.length || body.documents.length > 4) {
    throw new ValidationError();
  }
  const documents = body.documents.map((input) => {
    const doc = parseAcceptLegalDocumentRequest(input);
    if (!doc) throw new ValidationError();
    return {
      id: crypto.randomUUID(),
      document_type: doc.documentType,
      document_version: doc.documentVersion,
      document_hash: doc.documentHash,
    };
  });
  if (documents.length !== pending.length || !pending.every((row) => documents.some((doc) =>
    row.document_type === doc.document_type && row.document_version === doc.document_version &&
    row.document_hash === doc.document_hash
  ))) {
    throw new ValidationError("Please review the current documents.", 409);
  }

  if (profile.role === "individual_account") {
    if (body.signatory !== undefined) throw new ValidationError();
    return documents;
  }
  if (profile.role !== "workspace_admin") throw new ValidationError("Not applicable.", 403);
  const signatory = asRecord(body.signatory);
  if (signatory.authorized !== true) throw new ValidationError();
  const full_name = requireSignatoryName(signatory.full_name);
  const work_email = requireSignatoryEmail(signatory.work_email);
  const secret = Deno.env.get("ITX_SGW_INTERNAL_SECRET") ?? "";
  return await Promise.all(documents.map(async (doc) => {
    const { ciphertext, nonce, auth_tag, key_version } = await gateway("legal-signatory", {
      workspace_id: profile.workspace_id, id: doc.id, full_name, work_email,
    }, secret);
    // Never spread gateway responses or request bodies into the database call.
    if (key_version !== 1 || typeof ciphertext !== "string" || ciphertext.length < 40 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(ciphertext) ||
      typeof nonce !== "string" || !/^[A-Za-z0-9+/]{16}$/.test(nonce) ||
      typeof auth_tag !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(auth_tag)) {
      throw new Error("Invalid signatory envelope");
    }
    return { ...doc, ciphertext, nonce, auth_tag, key_version };
  }));
}
