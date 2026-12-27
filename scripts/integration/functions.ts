import { takeHandler } from "./serve.ts";

const handlers = new Map<string, ReturnType<typeof takeHandler>>();
const names = Deno.env.get("ALLOWED_FUNCTIONS")!.split(",");
for (const name of names) {
  if (!/^[a-zA-Z-]+$/.test(name)) throw new Error("Invalid function name");
  await import("../../supabase/functions/" + name + "/index.ts");
  handlers.set("/functions/v1/" + name, takeHandler());
}
Deno.serve({
  hostname: "127.0.0.1", port: 0,
  onListen: ({ port }) => console.log("READY " + port),
}, req => {
  const handler = handlers.get(new URL(req.url).pathname);
  return handler ? handler(req) : new Response(null, { status: 404 });
});
