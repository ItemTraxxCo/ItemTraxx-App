<template>
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="page-nav-left">
        <RouterLink class="button-link" :to="managerRoot">Back</RouterLink>
      </div>
      <h1>Quick return</h1>
      <p class="admin-hero-copy">Return items by barcode without needing a borrower ID.</p>
    </div>

    <div class="card admin-section-card">
      <div class="barcode-control">
        <span>Item barcode</span>
        <div class="input-row">
          <CheckoutScanField data-queue-undo ref="barcodeField" v-model="barcodeInput" label="Item barcode" placeholder="Scan or enter barcode"
            :invalid="false" :disabled="isBarcodeLoading||isSubmitting" @scan="addBarcode"/>
          <button type="button" class="button-primary" :disabled="isBarcodeLoading || isSubmitting" aria-keyshortcuts="Enter" @click="addBarcode">
            Add barcode <span aria-hidden="true">↵</span>
          </button>
        </div>
        <button
          type="button"
          class="quiet quick-return-camera-button"
          :disabled="isBarcodeLoading || isSubmitting"
          @click="scannerOpen = true"
        >
          <Glyph name="camera" /> Use device camera
        </button>
      </div>
      <h2>Return queue</h2>
      <p v-if="!barcodes.length && !isBarcodeLoading" class="muted">No items added yet.</p>
      <div v-if="barcodes.length" class="list">
        <ul>
          <li v-for="item in barcodes" :key="item.barcode">
            {{ item.name }}
            <span class="muted">({{ item.barcode }})</span>
            <button type="button" class="link" :disabled="isSubmitting || isBarcodeLoading" @click="removeBarcode(item.barcode)">
              Remove
            </button>
          </li>
        </ul>
      </div>
      <div v-if="isBarcodeLoading" role="status" aria-label="Looking up item" class="mgr-bone pending-item"></div>
      <div class="actions">
        <button
          type="button"
          class="button-primary"
          :disabled="isSubmitting || isBarcodeLoading || (!barcodes.length && !barcodeInput.trim())"
          aria-label="Complete quick return"
          :aria-keyshortcuts="mac ? 'Meta+Enter' : 'Control+Enter'"
          @click="submitReturn"
        >
          Complete quick return <kbd aria-hidden="true">{{ mac ? "⌘ ↵" : "Ctrl ↵" }}</kbd>
        </button>
      </div>

      <p v-if="error" class="error" v-app-toast-error>{{ error }}</p>
      <p v-if="success" class="success" v-app-toast-message>{{ success }}</p>
      <div v-if="lastSummary" class="muted">
        {{ lastSummary }}
      </div>
    </div>

    <CameraBarcodeScannerModal
      v-model="scannerOpen"
      mode="admin_quick_return"
      title="Scan item barcode"
      :auto-close-on-scan="false"
      :scan-history-items="scannerHistory"
      @scanned="handleScannerScan"
    />

  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import Glyph from "../../../components/manager/Glyph.vue";
import { RouterLink } from "vue-router";
import CameraBarcodeScannerModal from "../../../components/CameraBarcodeScannerModal.vue";
import {
  fetchItemByBarcode,
  formatSkippedBarcodeConflictMessage,
  submitCheckoutReturn,
  type ItemSummary,
} from "../../../services/checkoutService";
import { sanitizeInput } from "../../../utils/inputSanitizer";
import { toUserFacingErrorMessage } from "../../../services/appErrors";
import { readOfflineConnectionState } from "../../../services/offlineConnectionState";
import type { ScannerHistoryItem, ScannerScanEvent } from "../../../types/cameraScanner";
import { useManagerContext } from "../../../composables/useManagerContext";

const { managerRoot } = useManagerContext();
import { capturePostHogEvent } from "../../../services/posthogService";

import { useUndoToast } from "../../../composables/useUndoToast";
const { offerUndo, clearUndo } = useUndoToast();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const barcodeInput = ref("");
const barcodes = ref<ItemSummary[]>([]);
import CheckoutScanField from "../../../components/checkout/CheckoutScanField.vue"
const barcodeField = ref<InstanceType<typeof CheckoutScanField> | null>(null);

const isBarcodeLoading = ref(false);
const isSubmitting = ref(false);
const error = ref("");
const success = ref("");
const lastSummary = ref("");
const scannerOpen = ref(false);
let removedCode = "";

const scannerHistory = computed<ScannerHistoryItem[]>(() =>
  barcodes.value.map((item) => ({
    id: item.barcode,
    label: item.name,
    value: item.barcode,
  }))
);

const addBarcode = async () => {
  const sanitized = sanitizeInput(barcodeInput.value, { maxLen: 64 });
  barcodeInput.value = sanitized.value;
  if (sanitized.error) {
    error.value = sanitized.error;
    return;
  }
  const value = barcodeInput.value.trim();
  if (!value) return;
  if (barcodes.value.some((item) => item.barcode === value)) {
    barcodeInput.value = "";
    return;
  }
  error.value = "";
  isBarcodeLoading.value = true;
  try {
    const item = await fetchItemByBarcode(value);
    if (item.barcode === removedCode) clearUndo();
    barcodes.value = [...barcodes.value, item];
    barcodeInput.value = "";
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Invalid barcode. Please check it and try again.");
  } finally {
    isBarcodeLoading.value = false;
  }
};

const removeBarcode = (code: string) => {
  const index = barcodes.value.findIndex(item => item.barcode === code);
  if (index < 0 || isSubmitting.value) return;
  const [item] = barcodes.value.splice(index, 1);
  removedCode = code;
  offerUndo("Item removed.", `${item.name} · ${item.barcode}`, () => {
    if (!isSubmitting.value && !barcodes.value.some(row => row.barcode === code)) {
      barcodes.value.splice(index, 0, item);
    }
  });
};

const handleScannerScan = async (event: ScannerScanEvent) => {
  barcodeInput.value = event.value;
  await addBarcode();
};

const submitReturn = async () => {
  if (isSubmitting.value || isBarcodeLoading.value) return;
  error.value = "";
  success.value = "";
  if (barcodeInput.value.trim()) {
    await addBarcode();
    if (error.value) return;
  }
  if (barcodes.value.length === 0) {
    error.value = "Enter at least one barcode.";
    return;
  }

  clearUndo();
  isSubmitting.value = true;
  try {
    const submitResult = await submitCheckoutReturn(
      {
        borrower_id: "",
        item_barcodes: barcodes.value.map((item) => item.barcode),
        action_type: "admin_return",
      },
      {
        borrower: null,
        items: barcodes.value.map((item) => ({
          item: { ...item, checked_out_by: item.checked_out_by ?? null },
          intent: "quick_return" as const,
        })),
      },
    );
    if (submitResult.buffered) {
      const isOffline = !!readOfflineConnectionState().unreachable_since;
      const skippedBarcodes = new Set(submitResult.skippedBarcodes);
      const hasSkippedItems = skippedBarcodes.size > 0;
      const queuedItemCount = submitResult.queuedItemCount;
      const skippedCount = skippedBarcodes.size;
      const summaryParts = [];
      if (submitResult.processedItemCount > 0) summaryParts.push(`${submitResult.processedItemCount} processed`);
      summaryParts.push(`${queuedItemCount} saved for sync`);
      if (hasSkippedItems) {
        summaryParts.push(`${skippedCount} need attention (${[...skippedBarcodes].join(", ")})`);
      }
      success.value = isOffline
        ? `You're offline. ${queuedItemCount} item(s) are saved and will sync when you reconnect.`
        : `${queuedItemCount} item(s) are saved for automatic sync.`;
      lastSummary.value = summaryParts.join(" · ");
      error.value = hasSkippedItems
        ? formatSkippedBarcodeConflictMessage([...skippedBarcodes])
        : "";
      barcodes.value = hasSkippedItems
        ? barcodes.value.filter((item) => skippedBarcodes.has(item.barcode))
        : [];
      barcodeInput.value = "";
      return;
    }
    capturePostHogEvent("quick_return_completed", { items_returned: barcodes.value.length });
    success.value = "Quick return completed.";
    lastSummary.value = `Processed ${barcodes.value.length} item(s).`;
    barcodes.value = [];
    barcodeInput.value = "";
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Request failed. Please try again.");
  } finally {
    isSubmitting.value = false;
  }
};

function completeShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
      event.key !== "Enter" || event.metaKey !== mac || event.ctrlKey === mac ||
      scannerOpen.value || isSubmitting.value || isBarcodeLoading.value ||
      (!barcodes.value.length && !barcodeInput.value.trim()) ||
      document.querySelector('dialog[open], [aria-modal="true"]')) return;
  if (event.target instanceof Element && event.target !== document.body &&
      !event.target.closest(".barcode-control, .admin-section-card")) return;
  event.preventDefault();
  void submitReturn();
}

onUnmounted(() => window.removeEventListener("keydown", completeShortcut));
onMounted(() => {
  window.addEventListener("keydown", completeShortcut);
  barcodeField.value?.focus();
});
</script>

<style scoped>
.admin-section-card { max-width: 740px; }
.barcode-control { font-size: 12px; font-weight: 500; }
.input-row { margin-top: 6px; }
.input-row .scan-field { flex: 1; min-width: 0; }
.input-row button { white-space: nowrap; min-height: 36px; }
.barcode-control .quick-return-camera-button { margin: 16px 0; padding: 0; color: var(--muted); }
h2 { border-top: 1px solid var(--border); padding-top: 24px; }
ul { list-style: none; margin: 0; padding: 0; }
li { display: flex; align-items: center; gap: 8px; padding: 6px 0; overflow-wrap: anywhere; }
li button { margin-left: auto; }
.muted { margin: 0; color: var(--muted); }
.pending-item { width: 16ch; margin-block: 6px; }
.actions kbd { margin-left: 5px; padding: 2px 4px; border: 1px solid currentColor; border-radius: 4px; font: 500 11px/1.2 Inter, sans-serif; }
.actions { display: flex; justify-content: flex-end; margin-top: 72px; }
</style>
