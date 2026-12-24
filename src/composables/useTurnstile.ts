import { onMounted, onUnmounted, ref, watch, type Ref } from "vue";

type RenderOptions = {
  sitekey: string;
  action?: string;
  callback?: (token: string) => void;
  "error-callback"?: () => void;
  "expired-callback"?: () => void;
  theme?: "auto" | "light" | "dark";
};

type TurnstileTheme = NonNullable<RenderOptions["theme"]>;

type TurnstileApi = {
  render: (container: string | HTMLElement, options: RenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
let turnstileScriptPromise: Promise<void> | null = null;

const ensureTurnstileScript = () => {
  if (window.turnstile) {
    return Promise.resolve();
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`
    );
    if (existingScript) {
      existingScript.remove();
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    // Let the browser report full messages and stacks for errors thrown inside
    // the cross-origin Turnstile script. Without it, such errors reach
    // window.onerror redacted to a bare synthetic "Script error.".
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Turnstile script."));
    document.head.appendChild(script);
  }).catch((error) => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
};

export const useTurnstile = (
  siteKey?: string,
  theme?: Readonly<Ref<TurnstileTheme>>,
  action?: string,
) => {
  const containerRef = ref<HTMLElement | null>(null);
  const token = ref("");
  const isReady = ref(false);
  const loadError = ref("");
  let widgetId: string | null = null;
  let bootTimer: number | null = null;

  const clearBootTimer = () => {
    if (bootTimer) {
      window.clearInterval(bootTimer);
      bootTimer = null;
    }
  };

  const mountWidget = () => {
    if (!siteKey || !containerRef.value || widgetId) {
      return;
    }

    const api = window.turnstile as TurnstileApi | undefined;
    if (!api) {
      return;
    }

    try {
      widgetId = api.render(containerRef.value, {
        sitekey: siteKey,
        ...(action ? { action } : {}),
        theme: theme?.value ?? "auto",
        callback: (nextToken) => {
          token.value = nextToken;
          loadError.value = "";
        },
        "expired-callback": () => {
          token.value = "";
        },
        "error-callback": () => {
          token.value = "";
          loadError.value = "Security check failed to load correctly. Refresh and try again.";
        },
      });
      isReady.value = true;
      loadError.value = "";
    } catch {
      loadError.value = "Unable to initialize the security check. Refresh and try again.";
    }
  };

  if (theme) {
    watch(() => theme.value, () => {
      if (!widgetId) {
        return;
      }

      const api = window.turnstile as TurnstileApi | undefined;
      if (!api) {
        return;
      }

      try {
        api.remove(widgetId);
      } catch {
        return;
      }

      widgetId = null;
      token.value = "";
      isReady.value = false;
      mountWidget();
    });
  }

  const reset = () => {
    if (!widgetId || !window.turnstile) {
      token.value = "";
      return;
    }
    try {
      window.turnstile.reset(widgetId);
    } catch {
      // Keep login flow resilient even if Turnstile script glitches.
    }
    token.value = "";
  };

  const loadWidget = () => {
    if (!siteKey) {
      return;
    }
    loadError.value = "";
    void ensureTurnstileScript()
      .then(() => {
        mountWidget();
        if (!widgetId) {
          let attempts = 0;
          bootTimer = window.setInterval(() => {
            mountWidget();
            if (widgetId) {
              clearBootTimer();
            }
            attempts += 1;
            if (!widgetId && attempts >= 20) {
              loadError.value = "Security check did not finish loading. Refresh and try again.";
              clearBootTimer();
            }
          }, 250);
        }
      })
      .catch(() => {
        token.value = "";
        loadError.value = "Unable to load the security check. Check your connection and try again.";
      });
  };

  onMounted(() => {
    loadWidget();
  });

  onUnmounted(() => {
    clearBootTimer();
    if (widgetId && window.turnstile) {
      window.turnstile.remove(widgetId);
    }
    widgetId = null;
  });

  return {
    containerRef: containerRef as Ref<HTMLElement | null>,
    token,
    isReady,
    loadError,
    reset,
  };
};
