import { openItemUpdate, sealItemUpdate } from "./crypto.mjs";

export async function itemUpdates(bucket, dek, body, now) {
  if (!bucket) throw new Error("Missing update store");
  const prefix = "v1/" + body.workspace_id + "/" + body.item_id + "/";
  if (body.action === "post") {
    // Lexicographic R2 listing returns newest first. No names or content in keys/metadata.
    const id = crypto.randomUUID();
    const path = prefix + String(9999999999999 - now).padStart(13, "0") + "-" + id;
    const update = {
      id,
      created: new Date(now).toISOString(),
      author: body.author,
      text: body.text,
      photos: body.photos,
    };
    const sealed = await sealItemUpdate(dek, path, update);
    if (!await bucket.put(path, JSON.stringify(sealed))) throw new Error("Update not saved");
    return { update };
  }
  if (body.action !== "list") throw new Error("Invalid operation");
  const page = await bucket.list({ prefix, limit: 4, cursor: body.cursor || undefined });
  const updates = await Promise.all(page.objects.map(async ({ key }) => {
    if (!key.startsWith(prefix)) throw new Error("Invalid path");
    const entry = await bucket.get(key);
    return openItemUpdate(dek, key, await entry.json());
  }));
  return { updates, cursor: page.truncated ? page.cursor : null };
}

// Resume from the first remaining key on a lifecycle retry. Keep subrequests bounded.
export async function purgeItemUpdates(bucket, workspace) {
  const prefix = "v1/" + workspace + "/";
  for (let batch = 0; batch < 15; batch++) {
    const page = await bucket.list({ prefix, limit: 500 });
    const keys = page.objects.map(({ key }) => key);
    if (keys.some((key) => !key.startsWith(prefix))) throw new Error("Invalid path");
    if (keys.length) await bucket.delete(keys);
    if (!page.truncated) return;
  }
  throw new Error("Purge incomplete");
}
