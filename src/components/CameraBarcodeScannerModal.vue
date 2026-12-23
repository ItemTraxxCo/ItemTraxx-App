<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      class="scanner-modal-backdrop"
      :class="{
        'scanner-modal-backdrop-lab': labPreview,
        'checkout-scanner': checkoutLayout,
        'scanner-theme-light': themeMode === 'light',
        'scanner-theme-dark': themeMode === 'dark',
      }"
      @click.self="handleClose"
      @keydown="onScannerKey"
    >
      <div class="scanner-modal-card" role="dialog" aria-modal="true" :aria-label="title">
        <div class="scanner-modal-header">
          <div>
            <p v-if="!checkoutLayout" class="scanner-modal-eyebrow">ItemTraxx Camera Scanner</p>
            <h2>{{ title }}</h2>
          </div>
          <button v-if="!checkoutLayout" type="button" class="scanner-icon-button" @click="handleClose">x</button>
        </div>

        <div class="scanner-preview-shell">
          <div class="scanner-preview-frame">
            <div class="scanner-preview-visuals">
              <video ref="videoRef" class="scanner-video" playsinline muted autoplay></video>
              <div class="scanner-crosshair" aria-hidden="true"></div>
              <svg v-if="previewBox" class="scanner-detection-layer" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
                <rect
                  class="scanner-detection-box"
                  :class="`scanner-detection-${currentStatus}`"
                  :x="previewBox.x"
                  :y="previewBox.y"
                  :width="previewBox.width"
                  :height="previewBox.height"
                  rx="14"
                  ry="14"
                />
              </svg>
            </div>
            <div v-if="isStarting" class="scanner-overlay-message">Loading, please wait...</div>
            <div v-else-if="errorMessage" class="scanner-overlay-message scanner-overlay-error" v-app-toast-error>
              {{ errorMessage }}
            </div>
            <div
              v-if="props.mode === 'borrower' && currentDetection"
              class="scanner-inline-detection"
            >
              <strong>Scanned borrower</strong>
              <span data-session-replay-mask>{{ currentDetection.value }}</span>
            </div>
          </div>

          <div class="scanner-controls">
            <button v-if="!checkoutLayout" type="button" class="button-primary scanner-close-button" @click="handleClose">Close camera</button>
            <button
              type="button"
              class="button-secondary"
              :disabled="!capabilities.flashlightSupported"
              @click="toggleTorch"
            >
              {{ torchEnabled ? "Turn off flashlight" : "Turn on flashlight" }}
            </button>
            <button
              type="button"
              class="button-secondary"
              :disabled="!capabilities.canFlipCamera"
              @click="flipCamera"
            >
              Flip camera
            </button>
            <button
              v-if="!props.autoAcceptOnScan"
              type="button"
              class="button-primary"
              :disabled="!hasActiveCandidate"
              @click="manualConfirm"
            >
              Scan
            </button>
            <button v-if="checkoutLayout" ref="closeButton" type="button" class="button-primary scanner-close-button"
              aria-keyshortcuts="Escape" @click="handleClose">
              Close camera <kbd aria-hidden="true">Esc</kbd>
            </button>
          </div>
        </div>

        <div class="scanner-status-row">
          <div class="scanner-status-block">
            <div class="scanner-status-pill" :class="`scanner-status-${currentStatus}`">
              <span class="scanner-status-dot" aria-hidden="true"></span>
              <span>{{ statusLabel }}</span>
            </div>
            <p class="scanner-status-copy">{{ statusMessageText }}</p>
          </div>
          <span class="scanner-helper-text">
            {{ checkoutLayout ? "Keep the barcode in frame and avoid glare." : "Make sure the barcode is clearly visible, no glares, and well lit." }}
          </span>
        </div>

        <div v-if="props.mode !== 'borrower' && currentDetection" class="scanner-detected-card">
          <strong>Current barcode</strong>
          <span data-session-replay-mask>{{ currentDetection.value }}</span>
        </div>

        <div v-if="scanHistoryItems.length" class="scanner-history-card">
          <p class="checkout-subheading">Items</p>
          <ul class="checkout-inline-list">
            <li v-for="item in scanHistoryItems" :key="item.id" class="checkout-item-row">
              <span data-session-replay-mask>{{ item.label }}</span>
              <span class="muted">(<span data-session-replay-mask>{{ item.value }}</span>)</span>
              <span v-if="item.tagLabel" class="tag" :class="item.tagClass">
                {{ item.tagLabel }}
              </span>
              <button
                v-if="item.removable"
                type="button"
                class="chip-button"
                @click="removeHistory(item.id)"
              >
                Remove
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useCameraBarcodeScanner } from "../composables/useCameraBarcodeScanner";
import type { ScannerHistoryItem, ScannerMode, ScannerScanEvent, ScannerStatus, ScannerStatusEvent } from "../types/cameraScanner";

const props = withDefaults(defineProps<{
  modelValue: boolean;
  mode: ScannerMode;
  title: string;
  autoCloseOnScan?: boolean;
  autoAcceptOnScan?: boolean;
  labPreview?: boolean;
  checkoutLayout?: boolean;
  scanHistoryItems?: ScannerHistoryItem[];
}>(), {
  autoCloseOnScan: true,
  autoAcceptOnScan: true,
  labPreview: false,
  scanHistoryItems: () => [],
});

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
  scanned: [event: ScannerScanEvent];
  status: [event: ScannerStatusEvent];
  removeHistoryItem: [id: string];
  undo: [];
}>();

const {
  open,
  close,
  videoRef,
  isStarting,
  errorMessage,
  previewBox,
  currentDetection,
  status,
  statusMessageText,
  torchEnabled,
  capabilities,
  hasActiveCandidate,
  toggleTorch,
  flipCamera,
  manualConfirm,
} = useCameraBarcodeScanner({
  mode: () => props.mode,
  autoAccept: () => props.autoAcceptOnScan,
  onScanned: (event) => {
    emit("scanned", event);
    if (props.autoCloseOnScan) {
      clearCloseTimer();
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        emit("update:modelValue", false);
      }, AUTO_CLOSE_DELAY_MS);
    }
  },
  onStatus: (event) => {
    emit("status", event);
  },
});
void videoRef;

const AUTO_CLOSE_DELAY_MS = 520;
let closeTimer: number | null = null;

const clearCloseTimer = () => {
  if (closeTimer !== null) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }
};

const handleClose = () => {
  clearCloseTimer();
  emit("update:modelValue", false);
};

const closeButton = ref<HTMLButtonElement>();
watch(closeButton, button => {
  if (props.checkoutLayout) button?.focus({ preventScroll: true });
}, { flush: "post" });

function removeHistory(id: string) {
  if (props.checkoutLayout) closeButton.value?.focus({ preventScroll: true });
  emit("removeHistoryItem", id);
}

function onScannerKey(event: KeyboardEvent) {
  if (!props.checkoutLayout || event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    handleClose();
  } else if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault();
    emit("undo");
  } else if (event.key === "Tab") {
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button:enabled");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
}

const scanHistoryItems = computed(() => {
  if (props.mode === "borrower") return [];
  return props.scanHistoryItems ?? [];
});

const themeMode = ref<"light" | "dark">(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
let themeObserver: MutationObserver | null = null;

const syncTheme = () => {
  if (typeof document === "undefined") return;
  themeMode.value = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
};

watch(
  () => props.modelValue,
  (next) => {
    if (next) {
      clearCloseTimer();
      void open();
    } else {
      clearCloseTimer();
      close();
    }
  },
  { immediate: true }
);

const currentStatus = computed<ScannerStatus>(() => currentDetection.value?.status ?? status.value);

const statusLabel = computed(() => {
  switch (currentStatus.value) {
    case "success":
      return "Scan Successful";
    case "low_light":
      return "Too little light";
    case "glare":
      return "Glare detected";
    case "blurry":
      return "Blurry barcode";
    default:
      return "Barcode is not readable";
  }
});

onMounted(() => {
  syncTheme();
  if (typeof document !== "undefined") {
    themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }
});

onUnmounted(() => {
  clearCloseTimer();
  themeObserver?.disconnect();
  themeObserver = null;
});

</script>

<style scoped>
.scanner-modal-backdrop {
  --scanner-backdrop: rgba(10, 10, 10, 0.72);
  --scanner-card-bg: #151515;
  --scanner-card-text: #f3f3f0;
  --scanner-card-border: #2f2f2c;
  --scanner-muted: #a7a7a0;
  --scanner-panel-bg: #20201d;
  --scanner-panel-border: #2f2f2c;
  --scanner-icon-bg: #20201d;
  --scanner-icon-border: #3a3a35;
  --scanner-eyebrow: #a7a7a0;
  --scanner-frame-bg: #0b0b0b;
  --scanner-frame-border: #2f2f2c;
  --scanner-status-bg: #20201d;
  --scanner-status-border: #2f2f2c;
  --scanner-overlay-bg: rgba(16, 16, 16, 0.88);
  --scanner-overlay-error-bg: rgba(127, 29, 29, 0.92);
  position: fixed;
  inset: 0;
  z-index: 2200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: var(--scanner-backdrop);
}

.scanner-modal-backdrop.scanner-theme-light {
  --scanner-backdrop: rgba(247, 247, 245, 0.78);
  --scanner-card-bg: #ffffff;
  --scanner-card-text: #171717;
  --scanner-card-border: #d8d8d3;
  --scanner-muted: #5f6368;
  --scanner-panel-bg: #f1f1ee;
  --scanner-panel-border: #d8d8d3;
  --scanner-icon-bg: #f1f1ee;
  --scanner-icon-border: #d8d8d3;
  --scanner-eyebrow: #6f736f;
  --scanner-frame-bg: #101010;
  --scanner-frame-border: #d8d8d3;
  --scanner-status-bg: #f7f7f5;
  --scanner-status-border: #d8d8d3;
  --scanner-overlay-bg: rgba(255, 255, 255, 0.9);
  --scanner-overlay-error-bg: rgba(127, 29, 29, 0.9);
}

@media (min-width: 1100px) {
  .scanner-modal-backdrop-lab {
    background: var(--scanner-backdrop);
  }
}

.scanner-modal-card {
  width: min(820px, calc(100vw - 2rem));
  border-radius: 24px;
  border: 1px solid var(--scanner-card-border);
  background: var(--scanner-card-bg);
  color: var(--scanner-card-text);
  padding: 1.25rem;
}

.scanner-modal-header {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
}

.scanner-modal-eyebrow {
  margin: 0 0 0.35rem;
  text-transform: uppercase;
  letter-spacing: 0.16em;
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--scanner-eyebrow);
}

.scanner-modal-header h2 {
  margin: 0;
  font-size: clamp(1.35rem, 2.5vw, 1.9rem);
}

.scanner-icon-button {
  width: 2.4rem;
  height: 2.4rem;
  border-radius: 999px;
  border: 1px solid var(--scanner-icon-border);
  background: var(--scanner-icon-bg);
  color: inherit;
  font-size: 1.35rem;
}

.scanner-preview-shell {
  display: grid;
  gap: 1rem;
  margin-top: 1rem;
}

.scanner-preview-frame {
  position: relative;
  overflow: hidden;
  border-radius: 22px;
  border: 1px solid var(--scanner-frame-border);
  background: var(--scanner-frame-bg);
  min-height: min(52vh, 420px);
}

.scanner-preview-visuals {
  position: absolute;
  inset: 0;
  transform: scaleX(-1);
}

.scanner-video {
  width: 100%;
  height: min(52vh, 420px);
  display: block;
  object-fit: cover;
}

.scanner-crosshair {
  position: absolute;
  inset: 50% auto auto 50%;
  width: 42px;
  height: 42px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.scanner-crosshair::before,
.scanner-crosshair::after {
  content: "";
  position: absolute;
  background: rgba(230, 239, 248, 0.28);
  border-radius: 999px;
}

.scanner-crosshair::before {
  width: 2px;
  height: 42px;
  left: 20px;
  top: 0;
}

.scanner-crosshair::after {
  width: 42px;
  height: 2px;
  left: 0;
  top: 20px;
}

.scanner-detection-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.scanner-detection-box {
  border: 3px solid #34a853;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.02);
  box-shadow: 0 0 0 9999px rgba(6, 10, 16, 0.18);
  transition:
    left 120ms ease,
    top 120ms ease,
    width 120ms ease,
    height 120ms ease,
    border-color 120ms ease,
    box-shadow 120ms ease;
}

.scanner-detection-success {
  border-color: #34a853;
  box-shadow: 0 0 0 9999px rgba(6, 10, 16, 0.18);
}

.scanner-detection-low_light,
.scanner-detection-glare,
.scanner-detection-blurry {
  border-color: #b7791f;
  box-shadow: 0 0 0 9999px rgba(6, 10, 16, 0.18);
}

.scanner-detection-unscannable {
  border-color: #b91c1c;
  box-shadow: 0 0 0 9999px rgba(6, 10, 16, 0.18);
}

.scanner-overlay-message {
  position: absolute;
  inset: auto 1rem 1rem 1rem;
  border-radius: 12px;
  padding: 0.7rem 0.9rem;
  background: var(--scanner-overlay-bg);
  color: var(--scanner-card-text);
  font-weight: 600;
}

.scanner-overlay-error {
  background: var(--scanner-overlay-error-bg);
}

.scanner-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 0.8rem;
}

.scanner-controls .button-primary,
.scanner-controls .button-secondary {
  min-height: 2.35rem;
}

.scanner-controls .button-secondary {
  color: var(--scanner-card-text);
  background: var(--scanner-panel-bg);
  border-color: var(--scanner-panel-border);
}

.scanner-controls button:disabled {
  cursor: not-allowed;
  opacity: 1;
}

.scanner-controls .button-secondary:disabled,
.scanner-controls .button-primary:disabled {
  color: color-mix(in srgb, var(--scanner-card-text) 38%, transparent 62%);
  background: var(--scanner-panel-bg);
  border-color: color-mix(in srgb, var(--scanner-panel-border) 56%, transparent 44%);
  filter: saturate(0.45);
}


.scanner-status-row {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-top: 1rem;
}

.scanner-status-block {
  display: grid;
  gap: 0.45rem;
}

.scanner-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  border-radius: 999px;
  padding: 0.55rem 0.85rem;
  font-weight: 700;
  background: var(--scanner-status-bg);
  border: 1px solid var(--scanner-status-border);
}

.scanner-status-dot {
  width: 0.65rem;
  height: 0.65rem;
  border-radius: 999px;
  background: currentColor;
}

.scanner-status-copy {
  margin: 0;
  color: var(--scanner-muted);
  font-size: 0.92rem;
  line-height: 1.45;
}

.scanner-status-success {
  color: #34a853;
}

.scanner-status-low_light,
.scanner-status-glare,
.scanner-status-blurry {
  color: #b7791f;
}

.scanner-status-unscannable {
  color: #b91c1c;
}

.scanner-helper-text {
  color: var(--scanner-muted);
  font-size: 0.92rem;
  line-height: 1.5;
}

@media (max-width: 760px) {
  .scanner-status-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .scanner-preview-frame,
  .scanner-video {
    height: min(44vh, 360px);
  }
}

.scanner-detected-card,
.scanner-history-card {
  margin-top: 1rem;
  border-radius: 18px;
  border: 1px solid var(--scanner-panel-border);
  background: var(--scanner-panel-bg);
  padding: 0.9rem 1rem;
}

.scanner-detected-card strong,
.scanner-history-card strong {
  display: block;
  margin-bottom: 0.45rem;
  font-size: 0.85rem;
  color: color-mix(in srgb, var(--scanner-card-text) 82%, transparent 18%);
}

.scanner-detected-card span {
  display: block;
  font-family: ui-monospace, SFMono-Regular, SFMono-Regular, Consolas, monospace;
  font-size: 1rem;
  word-break: break-word;
}


.checkout-scanner { background: rgb(16 16 16 / .34); }
.checkout-scanner .scanner-modal-card {
  box-sizing: border-box;
  width: min(640px, 100%);
  max-height: calc(100dvh - 32px);
  overflow: auto;
  overscroll-behavior: contain;
  border-radius: 16px;
  box-shadow: 0 12px 48px #0002;
}
.checkout-scanner .scanner-modal-header h2 { font-size: 19px; letter-spacing: -.03em; margin: 0; }
.checkout-scanner .scanner-preview-frame, .checkout-scanner .scanner-video {
  height: clamp(150px, 37dvh, 320px);
  min-height: 0;
  border-radius: 11px;
}
.checkout-scanner .scanner-controls { gap: 8px; }
.checkout-scanner button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border-radius: 11px;
  min-height: 38px;
  font-size: 14px;
  line-height: 1;
  padding: 0 14px;
}
.checkout-scanner .scanner-close-button { margin-left: auto; }
.checkout-scanner kbd {
  font: 500 11px/1.25 Inter, sans-serif;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 5px;
}
.checkout-scanner :is(.scanner-detected-card, .scanner-history-card, .scanner-status-pill) {
  background: none;
  border: 0;
  padding: 0;
}
.checkout-scanner .scanner-history-card { font-size: 14px; }
.checkout-scanner .checkout-inline-list { list-style: none; margin: 0; padding: 0; max-height: 24dvh; overflow: auto; }
.checkout-scanner .checkout-item-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  border-top: 1px solid var(--border);
  padding: 6px 0;
  overflow-wrap: anywhere;
}
.checkout-scanner .tag { margin-left: auto; border: 0; background: none; padding: 0; font-size: 13px; }
.checkout-scanner .chip-button { border: 0; padding: 0 6px; font-size: 13px; background: none; color: var(--muted); }
.checkout-scanner .chip-button:hover { color: var(--danger); }
@media (max-width: 580px) {
  .checkout-scanner .scanner-modal-card { padding: 16px; }
  .checkout-scanner .scanner-controls button { flex: 1 1 auto; padding: 0 8px; }
  .checkout-scanner .scanner-close-button { flex-basis: 100%; }
}
</style>
