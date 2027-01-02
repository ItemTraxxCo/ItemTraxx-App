import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handleRequest } from "../../../cloudflare/sgw/worker.mjs";
import {
  decryptPayload, generateWorkspaceKeys, openSignatory, unwrapWorkspaceKeys,
} from "../../../cloudflare/sgw/crypto.mjs";
import { callGateway } from "../crypto-broker/gateway.ts";
import { ValidationError } from "../_shared/validation.ts";
import { prepareLegalRecords } from "./records.ts";

const workspace_id = crypto.randomUUID();
const primary = { role: "workspace_admin", workspace_id };
const individual = { role: "individual_account", workspace_id };
const terms = { document_type: "terms_of_service", document_version: "v1", document_hash: "a".repeat(64) };
const documents = [terms, { ...terms, document_type: "dpa" }];
const signatory = { authorized: true, full_name: "Ada Li", work_email: "ada@example.org" };

Deno.test("individual acceptance never calls SGW and rejects signatory fields", async () => {
  const body = { documents: [{ ...terms, ciphertext: "forged", full_name: "injected" }] };
  const records = await prepareLegalRecords(body, individual, [terms], () => { throw new Error("SGW called"); });
  assertEquals(records, [{ ...terms, id: records[0].id }]);
  await assertRejects(() => prepareLegalRecords({ ...body, signatory }, individual, [terms]), ValidationError);
});

Deno.test("require authorization, valid name, work email and exactly the pending versions before encryption", async () => {
  let called = false;
  const gateway = () => { called = true; return Promise.resolve({}); };
  for (const invalid of [
    undefined, {}, { ...signatory, authorized: false }, { ...signatory, full_name: " " },
    { ...signatory, full_name: "123" }, { ...signatory, full_name: "A".repeat(161) },
    { ...signatory, work_email: "invalid" }, { ...signatory, work_email: "" },
    { ...signatory, work_email: "ada@example..org" }, { ...signatory, work_email: "ada@-example.org" },
    { ...signatory, full_name: "Ada\u200b Li" },
  ]) {
    await assertRejects(() => prepareLegalRecords({ documents, signatory: invalid }, primary, documents, gateway), ValidationError);
  }
  for (const invalid of [[], [terms], [terms, terms], [...documents, terms],
    [terms, { ...documents[1], document_hash: "b".repeat(64) }]]) {
    await assertRejects(() => prepareLegalRecords({ documents: invalid, signatory }, primary, documents, gateway), ValidationError);
  }
  assert(!called);
});

Deno.test("unavailable or malformed SGW responses cannot produce a database record", async () => {
  await assertRejects(() => prepareLegalRecords({ documents, signatory }, primary, documents,
    () => Promise.resolve({ ...signatory, ciphertext: "bad" })));
  await assertRejects(() => prepareLegalRecords({ documents, signatory }, primary, documents,
    () => Promise.reject(new Error("unavailable"))));
});

Deno.test("real SGW seals both fields for each acceptance and isolates them from borrower decrypt", async () => {
  const kek = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await generateWorkspaceKeys(kek, workspace_id);
  const { dek } = await unwrapWorkspaceKeys(kek, workspace_id, wrapped);
  const secret = "s".repeat(32);
  const env = {
    MASTER_KEK: btoa(String.fromCharCode(...kek)), KMS_INTERNAL_SECRET: secret,
    KEYS: { get: async (key: string) => key === workspace_id ? JSON.stringify(wrapped) : null },
  };
  const localFetch = (input: string | URL | Request, init?: RequestInit) =>
    handleRequest(new Request(input, init), env, async () => true);
  const records = await prepareLegalRecords({ documents, signatory }, primary, documents,
    async (op, body) => ({ ...await callGateway(op, body, secret, localFetch), ...signatory }));
  assertEquals(records.length, 2);
  assert(records[0].id !== records[1].id);
  assert(!JSON.stringify(records).includes(signatory.full_name));
  assert(!JSON.stringify(records).includes(signatory.work_email));
  for (const row of records) {
    assertEquals(Object.keys(row).sort(), [
      "auth_tag", "ciphertext", "document_hash", "document_type", "document_version", "id", "key_version", "nonce",
    ]);
    assertEquals(await openSignatory(dek, workspace_id, row.id, row), {
      full_name: signatory.full_name, work_email: signatory.work_email,
    });
    await assertRejects(() => openSignatory(dek, workspace_id, crypto.randomUUID(), row));
    await assertRejects(() => openSignatory(dek, crypto.randomUUID(), row.id, row));
    await assertRejects(() => decryptPayload(dek, workspace_id, row.id, row));
  }
});
