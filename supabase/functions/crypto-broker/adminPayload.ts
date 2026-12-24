import { optionalText, ValidationError } from "../_shared/validation.ts";

export function layoutPatch(body: Record<string, unknown>) {
  const { collapsed, shortcuts } = body;
  if (typeof collapsed === "boolean") return { collapsed };
  const allowed = ["item", "borrower", "export", "barcodes", "checkout", "accounts", "status"];
  if (
    !Array.isArray(shortcuts) || shortcuts.length > 4 || new Set(shortcuts).size !== shortcuts.length ||
    shortcuts.some((k) => !allowed.includes(k))
  ) throw new ValidationError();
  return { shortcuts };
}

export function updatePayload(body: Record<string, unknown>, author: string) {
  if (body.action === "updates_list") {
    return { action: "list", cursor: optionalText(body.cursor, { maxLen: 2048 }) };
  }
  const { text, photos } = body;
  if (
    typeof text !== "string" || text.length > 2000 || !Array.isArray(photos) || photos.length > 3 ||
    (!text.trim() && !photos.length)
  ) throw new ValidationError();
  for (const photo of photos) {
    if (typeof photo !== "string" || photo.length > 280000 || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)) {
      throw new ValidationError();
    }
    try {
      const bytes = atob(photo);
      if (!bytes.endsWith("\xff\xd9")) throw new ValidationError();
    } catch {
      throw new ValidationError();
    }
  }
  return { action: "post", text: text.trim(), photos, author };
}
