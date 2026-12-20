export type PostHogIdentityAction =
  | { type: "reset" }
  | { type: "identify"; distinctId: string; role?: string }
  // Auth has not resolved yet (public-route bootstrap). PostHog keeps its
  // stored identity untouched and holds telemetry until a real action lands.
  | { type: "pending" };

type IdentityListener = (action: PostHogIdentityAction) => void;

let currentAction: PostHogIdentityAction = { type: "reset" };
let listener: IdentityListener | null = null;
let held = false;

const publish = () => listener?.(currentAction);

export const setPostHogIdentity = (distinctId: string, role?: string) => {
  held = false;
  currentAction = { type: "identify", distinctId, ...(role ? { role } : {}) };
  publish();
};

export const resetPostHogIdentity = () => {
  // While held, a signed-out state is provisional; the release publishes it.
  if (held) return;
  currentAction = { type: "reset" };
  publish();
};

// Public routes publish a provisional signed-out state before the session
// probe answers. Holding prevents that placeholder from resetting a stored
// signed-in identity (which would split the user's session on reload).
export const holdPostHogIdentity = () => {
  held = true;
  currentAction = { type: "pending" };
  publish();
};

// Called once the bootstrap settles, whatever the outcome. If no identity was
// set during the hold, the visitor is treated as signed out.
export const releasePostHogIdentityHold = () => {
  if (!held) return;
  held = false;
  if (currentAction.type === "pending") currentAction = { type: "reset" };
  publish();
};

export const subscribePostHogIdentity = (nextListener: IdentityListener) => {
  listener = nextListener;
  nextListener(currentAction);
  return () => {
    if (listener === nextListener) listener = null;
  };
};
