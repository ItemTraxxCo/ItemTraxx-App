// Test import map replaces only the std listener used by _shared/serve.ts.
// Capture each handler including its normal telemetry wrapper.
type Handler = (req: Request) => Response | Promise<Response>;
let registered: Handler | undefined;
export function serve(handler: Handler) {
  if (registered) throw new Error('Duplicate function listener');
  registered = handler;
}
export function takeHandler() {
  if (!registered) throw new Error('Missing function listener');
  const handler = registered;
  registered = undefined;
  return handler;
}
