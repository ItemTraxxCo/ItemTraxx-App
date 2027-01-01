export type Workspace = { id: string; name: string; connections: { protocol: string; verified: boolean }[] };
const origin = (import.meta.env.VITE_EDGE_PROXY_URL?.trim() || location.origin).replace(/\/+$/, "");

export async function listSsoWorkspaces(): Promise<Workspace[]> {
  const response = await fetch(origin + "/api/itemtraxx/sso/providers", { redirect: "error", credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error();
  const { oversight } = await response.json();
  if (!Array.isArray(oversight)) throw new Error();
  return oversight;
}
