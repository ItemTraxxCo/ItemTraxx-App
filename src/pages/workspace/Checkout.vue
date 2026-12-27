<template>
  <main class="page checkout-page">
    <img class="checkout-brand-logo" :src="brandLogoUrl" alt="ItemTraxx Co" />
    <h1>Checkout and return</h1>
    <div class="desk" :class="{ loaded: showDesk }" :aria-busy="isBorrowerLoading">
      <aside v-if="showDesk" aria-label="Borrower">
        <h2>Borrower</h2>
        <div class="identity">
          <div v-if="borrower" class="checkout-borrower-summary" data-session-replay-mask>
            <strong>{{ borrower.username }}</strong><small>ID: {{ borrower.borrower_id }}</small>
          </div>
          <button class="quiet" :disabled="busy" @click="changeDialog?.showModal()">Change</button>
        </div>
        <h2>Currently checked out <span v-if="!isBorrowerLoading">{{ checkedOutItem.length }}</span></h2>
        <CheckoutBones v-if="isBorrowerLoading">
          <span v-for="label in ['Laptop computer', 'Wireless headphones', 'USB charger']" :key="label" class="loan">{{ label }}</span>
        </CheckoutBones>
        <ul v-else-if="checkedOutItem.length" class="loans" data-session-replay-mask>
          <li v-for="item in checkedOutItem" :key="item.id" class="loan">{{ item.name }}</li>
        </ul>
        <p v-else class="muted">No items currently checked out.</p>
      </aside>
      <section>
        <div>
          <label @click="scanField?.focus()">{{ fieldLabel }}</label>
          <div class="scan-row">
            <CheckoutScanField
              ref="scanField"
              v-model="scanValue"
              :label="fieldLabel"
              :placeholder="showDesk ? 'Scan or enter barcode' : 'Enter a borrower ID to begin.'"
              :disabled="isBorrowerLoading || isSubmitting"
              :invalid="invalid"
              @scan="scan"
            />
            <button class="button-primary" :disabled="busy" aria-keyshortcuts="Enter" @click="scan">
              <span>{{ showDesk ? "Add barcode" : isBorrowerLoading ? "Looking up…" : "Load borrower" }}</span>
              <kbd v-if="showDesk" aria-hidden="true">↵</kbd>
            </button>
          </div>
          <button class="quiet camera" :disabled="busy" @click="openCamera">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0"/></svg>
            <span>Use device camera</span>
          </button>
        </div>
        <template v-if="showDesk">
          <h2>Items <span v-if="!isBorrowerLoading">{{ barcodes.length }}</span></h2>
          <CheckoutBones v-if="isBorrowerLoading">
            <div v-for="label in ['Laptop computer', 'Camera', 'Wireless headphones']" :key="label" class="item-row">
              <span>{{ label }}</span><small>ITX-0000</small>
            </div>
          </CheckoutBones>
          <ul v-else-if="barcodes.length" ref="batch" aria-label="Scanned items" class="batch" tabindex="0" data-session-replay-mask>
            <li v-for="item in barcodes" :key="item.barcode" class="item-row"
              :class="{ recent: recent === item.barcode, duplicate: duplicate === item.barcode, problem: duplicate === item.barcode || conflicts.includes(item.barcode) }">
              <div class="item-name">{{ item.name }} <small>{{ item.barcode }}</small></div>
              <span :class="getActionClass(item.barcode)">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path :d="isReturn(item.barcode) ? 'M10 5 3 12l7 7M3 12h12q5 0 5 6' : 'M5 19 19 5M6 5h13v13'" />
                </svg>
                {{ getActionLabel(item.barcode) }}
              </span>
              <button class="quiet" :disabled="busy" @click="removeBarcode(item.barcode)">Remove</button>
            </li>
          </ul>
          <p v-else class="muted">Scan an item to start the transaction.</p>
          <div class="summary">
            <span class="muted">{{ isBorrowerLoading ? "" : totals }}</span>
            <button class="button-primary" :disabled="busy || !barcodes.length" :aria-keyshortcuts="mac ? 'Meta+Enter' : 'Control+Enter'" @click="submit">
              <span>{{ isSubmitting ? "Saving…" : retry ? "Retry transaction" : "Complete transaction" }}</span>
              <kbd aria-hidden="true">{{ mac ? "⌘ ↵" : "Ctrl Enter" }}</kbd>
            </button>
          </div>
        </template>
      </section>
    </div>

    <dialog ref="changeDialog" aria-labelledby="change-heading" aria-describedby="change-message" @click="dismissBackdrop">
      <h2 id="change-heading">Change borrower?</h2>
      <p id="change-message" data-session-replay-mask>
        {{ barcodes.length
          ? `Switching borrowers will discard ${discardSummary} for ${borrower?.username}. Nothing in this transaction will be saved.`
          : "Return to the borrower ID field? There are no unsaved scans." }}
      </p>
      <div class="dialog-actions">
        <button autofocus aria-keyshortcuts="Escape" @click="changeDialog?.close()"><span>Cancel</span><kbd aria-hidden="true">Esc</kbd></button>
        <button class="button-primary" @click="changeBorrower"><span>{{ barcodes.length ? "Discard and change" : "Change borrower" }}</span></button>
      </div>
    </dialog>

    <div v-if="toast" :key="toast.id" class="toast" :class="{ 'toast-persist': toast.processing, actionable: toast.action }"
      :role="toast.error ? 'alert' : 'status'" @animationend="onToastEnd">
      <div class="toast-title">{{ toast.title }}</div>
      <div class="toast-body" data-session-replay-mask>{{ toast.message }}</div>
      <div v-if="toast.action" class="toast-actions">
        <button v-if="toast.action === 'undo'" class="toast-action-button" :aria-keyshortcuts="mac ? 'Meta+Z' : 'Control+Z'" @click="undoRemoval">
          Undo <kbd aria-hidden="true">{{ mac ? "⌘ Z" : "Ctrl Z" }}</kbd>
        </button>
        <button v-else class="toast-action-button" aria-keyshortcuts="Alt+Enter" @click="downloadReceiptPdf">
          Download transaction receipt <kbd aria-hidden="true">{{ mac ? "⌥ Return" : "Alt Enter" }}</kbd>
        </button>
      </div>
    </div>
    <CameraBarcodeScannerModal checkout-layout v-model="borrowerScannerOpen" mode="borrower" title="Scan borrower barcode" @scanned="handleBorrowerScan" />
    <CameraBarcodeScannerModal checkout-layout v-model="itemScannerOpen" mode="checkout_item" title="Scan item barcode"
      :auto-close-on-scan="false" :scan-history-items="itemScannerHistory" @undo="undoRemoval" @scanned="handleItemScan" @remove-history-item="removeBarcode" />
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import CameraBarcodeScannerModal from "../../components/CameraBarcodeScannerModal.vue";
import CheckoutScanField from "../../components/checkout/CheckoutScanField.vue";
import CheckoutBones from "../../components/checkout/CheckoutBones.vue";
import {
  consumeCheckoutOfflineWarning,
  fetchCheckedOutItem,
  fetchItemByBarcode,
  fetchBorrowerByBorrowerId,
  formatSkippedBarcodeConflictMessage,
  submitCheckoutReturn,
  syncCheckoutQueues,
  type ItemSummary,
  type BorrowerSummary,
} from "../../services/checkoutService";

import { readOfflineConnectionState } from "../../services/offlineConnectionState";
import { sanitizeInput } from "../../utils/inputSanitizer";
import { preloadImages } from "../../utils/preloadImages";
import { getAuthState } from "../../store/authState";
import { AppError, OfflineDataRecoveryError, toUserFacingErrorMessage } from "../../services/appErrors";
import {
  capturePostHogEvent,
  capturePostHogException,
  getPostHogErrorCode,
} from "../../services/posthogService";
import type { ScannerHistoryItem, ScannerScanEvent } from "../../types/cameraScanner";

const isBorrowerLoading = ref(false);
const isBarcodeLoading = ref(false);
const isSubmitting = ref(false);
const borrowerId = ref("");
const barcodeInput = ref("");
const barcodes = ref<ItemSummary[]>([]);
const borrower = ref<BorrowerSummary | null>(null);
const checkedOutItem = ref<ItemSummary[]>([]);
const borrowerScannerOpen = ref(false);
const itemScannerOpen = ref(false);
const lightBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_LIGHT_URL as string | undefined;
const darkBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_DARK_URL as string | undefined;
const themeMode = ref<"light" | "dark">(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
const brandLogoUrl = computed(() =>
  themeMode.value === "light"
    ? lightBrandLogoUrl || darkBrandLogoUrl || "/brand/logo-light.png"
    : darkBrandLogoUrl || lightBrandLogoUrl || "/brand/logo-dark.png"
);
const syncInFlight = ref(false);
let themeObserver: MutationObserver | null = null;
const receipt = ref<{
  timestamp: string;
  borrowerUsername: string;
  borrowerId: string;
  workspaceId: string | null;
  operatorEmail: string;
  checkouts: number;
  returns: number;
  items: Array<{ name: string; barcode: string; action: "checkout" | "return" }>;
} | null>(null);

const syncOfflineBuffer = async (force = false) => {
  if (syncInFlight.value) return;
  if (!force && !navigator.onLine) return;
  syncInFlight.value = true;
  try {
    await syncCheckoutQueues({ force });
    const queueWarning = consumeCheckoutOfflineWarning();
    if (queueWarning) {
      notify({ title: "Offline cache reset.", message: queueWarning, error: true });
    }
  } catch (error) {
    if (!(error instanceof OfflineDataRecoveryError)) throw error;
    // OfflineWorkflowStatus displays recovery guidance. Online scans can continue.
  } finally {
    syncInFlight.value = false;
  }
};

const waitForPendingSync = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (!syncInFlight.value) return;
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }
};

const downloadReceiptPdf = async () => {
  if (!receipt.value) return;
  const snapshot = receipt.value;
  try {
    const { downloadTransactionReceiptPdf } = await import("../../services/receiptPdfService");
    await downloadTransactionReceiptPdf(snapshot);
  } catch {
    if (receipt.value === snapshot) {
      notify({ title: "Receipt download failed.", message: "Your transaction is saved. Try downloading again.", action: "receipt", error: true });
    }
  }
};


// A borrower miss is a product signal, not an exception. Bucket it so typos stay
// countable without a borrower ID ever leaving the device.
const borrowerLookupFailureReason = (err: unknown) => {
  if (!(err instanceof AppError)) return "unknown";
  return err.code.toLowerCase();
};

const scanField = ref<InstanceType<typeof CheckoutScanField>>();
const changeDialog = ref<HTMLDialogElement>();
const batch = ref<HTMLUListElement>();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const showDesk = computed(() => !!borrower.value);
const busy = computed(() => isSubmitting.value || isBorrowerLoading.value || isBarcodeLoading.value);
const fieldLabel = computed(() => showDesk.value ? "Item barcode" : "Borrower ID");
const invalid = ref(false);
const retry = ref(false);
const conflicts = ref<string[]>([]);
const scanValue = computed({
  get: () => showDesk.value ? barcodeInput.value : borrowerId.value,
  set(value: string) {
    invalid.value = false;
    if (borrower.value) barcodeInput.value = value;
    else borrowerId.value = value;
  },
});

const loanCodes = computed(() => new Set(checkedOutItem.value.map(item => item.barcode)));
const isReturn = (code: string) => loanCodes.value.has(code);
const getActionLabel = (code: string) => isReturn(code) ? "Return" : "Checkout";
const getActionClass = (code: string) => isReturn(code) ? "tag-return" : "tag-checkout";
const itemScannerHistory = computed<ScannerHistoryItem[]>(() =>
  barcodes.value.map(item => ({
    id: item.barcode,
    label: item.name,
    value: item.barcode,
    tagLabel: getActionLabel(item.barcode),
    tagClass: getActionClass(item.barcode),
    removable: true,
  }))
);
const counts = computed(() => {
  const returns = barcodes.value.filter(item => isReturn(item.barcode)).length;
  const checkouts = barcodes.value.length - returns;
  return [`${checkouts} checkout${checkouts === 1 ? "" : "s"}`, `${returns} return${returns === 1 ? "" : "s"}`];
});
const totals = computed(() => counts.value.join(" · "));
const discardSummary = computed(() => counts.value.filter(text => !text.startsWith("0 ")).join(" and "));

type Removed = { item: ItemSummary; index: number };
type Toast = {
  title: string;
  message: string;
  error?: boolean;
  processing?: boolean;
  action?: "undo" | "receipt";
  removed?: Removed;
};
const toast = ref<(Toast & { id: number }) | null>(null);
let toastId = 0;
const notify = (details: Toast) => { toast.value = { ...details, id: ++toastId }; };
function onToastEnd(event: AnimationEvent) {
  if (event.animationName === "toast-out" && event.target === event.currentTarget) toast.value = null;
}

const recent = ref("");
const duplicate = ref("");
let highlightTimer: number | undefined;
function highlight(code: string, repeated = false) {
  clearTimeout(highlightTimer);
  recent.value = repeated ? "" : code;
  duplicate.value = repeated ? code : "";
  highlightTimer = window.setTimeout(() => {
    recent.value = "";
    duplicate.value = "";
  }, repeated ? 1900 : 850);
  void nextTick(() => {
    const list = batch.value;
    const row = list?.querySelector<HTMLElement>(repeated ? ".duplicate" : ".recent");
    if (!list || !row) return;
    const bounds = list.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom;
  });
}

function focusScan() {
  if (!busy.value && !borrowerScannerOpen.value && !itemScannerOpen.value &&
      !document.querySelector('dialog[open], [aria-modal="true"]')) {
    scanField.value?.focus(invalid.value);
  }
}
watch([borrowerScannerOpen, itemScannerOpen], () => focusScan(), { flush: "post" });

function clearTransaction() {
  borrowerId.value = "";
  borrower.value = null;
  checkedOutItem.value = [];
  barcodeInput.value = "";
  barcodes.value = [];
  invalid.value = retry.value = false;
  conflicts.value = [];
  duplicate.value = recent.value = "";
}

function changeBorrower() {
  if (busy.value) return;
  changeDialog.value?.close();
  clearTransaction();
  toast.value = null;
  receipt.value = null;
  void nextTick(focusScan);
}

function dismissBackdrop(event: MouseEvent) {
  const dialog = changeDialog.value;
  if (!dialog || event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
}

function openCamera() {
  if (borrower.value) itemScannerOpen.value = true;
  else borrowerScannerOpen.value = true;
}

function handleShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.shiftKey || event.repeat || busy.value ||
      borrowerScannerOpen.value || itemScannerOpen.value || changeDialog.value?.open) return;
  // Blank-space clicks move focus to the document. Never submit behind another UI.
  const target = event.target;
  if (target instanceof Element && target !== document.body && target !== document.documentElement &&
      (!target.closest(".checkout-page") || target.closest("input, textarea, select, [contenteditable]"))) return;
  if (document.querySelector('dialog[open], [aria-modal="true"], .menu-button[aria-expanded="true"]')) return;
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (mod && !event.altKey && event.key === "Enter" && borrower.value) {
    event.preventDefault();
    if (barcodeInput.value.trim()) {
      notify({ title: "Barcode not added.", message: "Add or clear the barcode before completing the transaction.", error: true });
      focusScan();
    } else if (barcodes.value.length) void submit();
  } else if (!scanField.value?.hasTextFocus() && toast.value?.action) {
    if (mod && !event.altKey && event.key.toLowerCase() === "z" && toast.value.action === "undo") {
      event.preventDefault();
      undoRemoval();
    } else if (event.altKey && !event.metaKey && !event.ctrlKey && event.key === "Enter" && toast.value.action === "receipt") {
      event.preventDefault();
      void downloadReceiptPdf();
    }
  }
}

function scan() {
  if (isBorrowerLoading.value || isSubmitting.value) return;
  if (borrower.value) void addBarcode();
  else void loadBorrower();
}

function borrowerError(message: string) {
  invalid.value = true;
  notify({ title: "Unable to load borrower.", message, error: true });
  void nextTick(focusScan);
}

async function loadBorrower() {
  if (busy.value || borrower.value) return;
  const sanitized = sanitizeInput(borrowerId.value, { maxLen: 32 });
  borrowerId.value = sanitized.value;
  if (sanitized.error || !sanitized.value) return borrowerError(sanitized.error || "Enter a borrower ID.");
  isBorrowerLoading.value = true;
  invalid.value = false;
  toast.value = null;
  receipt.value = null;
  try {
    const row = await fetchBorrowerByBorrowerId(sanitized.value);
    // Stay on the ID form until lookup succeeds. Keep scanning locked until loans are known.
    borrower.value = row;
    try {
      // Cached loans can resolve before the browser paints the skeleton.
      const offline = !navigator.onLine || !!readOfflineConnectionState().unreachable_since;
      const [loans] = await Promise.all([
        fetchCheckedOutItem(row.id),
        offline ? new Promise<void>(resolve => window.setTimeout(resolve, 350)) : undefined,
      ]);
      checkedOutItem.value = loans;
    } catch (err) {
      borrower.value = null;
      borrowerError(toUserFacingErrorMessage(err, "Unable to load checked-out items. Please try again."));
    }
  } catch (err) {
    borrowerError(toUserFacingErrorMessage(err, "Unable to load borrower. Please try again."));
    capturePostHogEvent("checkout_borrower_lookup_failed", { reason: borrowerLookupFailureReason(err) });
  } finally {
    isBorrowerLoading.value = false;
    await nextTick();
    focusScan();
  }
}

async function handleBorrowerScan(event: ScannerScanEvent) {
  if (busy.value || borrower.value) return;
  borrowerId.value = event.value;
  await loadBorrower();
}

// Camera and keyboard scanners can deliver more codes while a lookup is pending.
// Capture each completed scan immediately and apply the results in scan order.
const pendingScans: string[] = [];
async function addBarcode(raw = barcodeInput.value) {
  if (!borrower.value || !raw.trim()) return;
  pendingScans.push(raw);
  barcodeInput.value = "";
  invalid.value = false;
  if (isBarcodeLoading.value) return;
  isBarcodeLoading.value = true;
  if (toast.value?.error) toast.value = null;
  try {
    while (pendingScans.length) {
      const sanitized = sanitizeInput(pendingScans.shift()!, { maxLen: 64 });
      const error = sanitized.error || await lookupBarcode(sanitized.value);
      if (error) {
        // Never overwrite a newer scan or select text the operator is still typing.
        if (!pendingScans.length && !barcodeInput.value) {
          barcodeInput.value = sanitized.value;
          invalid.value = true;
        }
        notify({ title: "Unable to add item.", message: error, error: true });
      }
    }
  } finally {
    isBarcodeLoading.value = false;
    await nextTick();
    focusScan();
  }
}

async function lookupBarcode(value: string) {
  const alreadyQueued = (code: string) => {
    const existing = barcodes.value.find(item => item.barcode === code);
    if (!existing) return false;
    notify({ title: "Duplicate scan.", message: `${existing.name} is already in this transaction.`, error: true });
    highlight(code, true);
    return true;
  };
  if (alreadyQueued(value)) return;
  try {
    const item = await fetchItemByBarcode(value);
    if (alreadyQueued(item.barcode)) return;
    const status = String(item.status ?? "").toLowerCase();
    if (status === "checked_out" && !isReturn(item.barcode)) return "Item already checked out.";
    if (status !== "available" && status !== "checked_out") {
      return "Only available items can be added to checkout or return.";
    }
    if (toast.value?.removed?.item.barcode === item.barcode) toast.value = null;
    barcodes.value.push(item);
    highlight(item.barcode);
  } catch (err) {
    return toUserFacingErrorMessage(err, "Invalid barcode. Please check it and try again.");
  }
}

function handleItemScan(event: ScannerScanEvent) {
  if (!isSubmitting.value) void addBarcode(event.value);
}

function removeBarcode(code: string) {
  if (isSubmitting.value) return;
  const index = barcodes.value.findIndex(item => item.barcode === code);
  if (index < 0) return;
  const item = barcodes.value.splice(index, 1)[0]!;
  if (!barcodes.value.length) retry.value = false;
  notify({ title: "Item removed.", message: `${item.name} · ${code}`, action: "undo", removed: { item, index } });
  void nextTick(focusScan);
}

function undoRemoval() {
  const removed = toast.value?.removed;
  if (!removed || busy.value || !borrower.value) return;
  toast.value = null;
  if (!barcodes.value.some(item => item.barcode === removed.item.barcode)) {
    barcodes.value.splice(removed.index, 0, removed.item);
    highlight(removed.item.barcode);
  }
  void nextTick(focusScan);
}

// checkoutService reports a completed batch with skipped items as a 409.
// Only narrow the queue when the response accounts for every scanned item.
function confirmedSkips(error: unknown): string[] {
  if (!(error instanceof Error) || !("status" in error) || error.status !== 409 || !("data" in error)) return [];
  const data = error.data;
  if (!data || typeof data !== "object" || !("success" in data) || data.success !== true ||
      !("skipped_barcodes" in data) || !Array.isArray(data.skipped_barcodes) || !("processed" in data)) return [];
  const codes = new Set(data.skipped_barcodes);
  const skipped = barcodes.value.filter(item => codes.has(item.barcode));
  return data.processed === barcodes.value.length - skipped.length ? skipped.map(item => item.barcode) : [];
}

async function submit() {
  if (busy.value || !borrower.value || !barcodes.value.length) return;
  isSubmitting.value = true;
  retry.value = false;
  toast.value = null;
  try {
    if (barcodeInput.value.trim()) {
      await addBarcode();
      if (invalid.value) return;
    }
    if (navigator.onLine) {
      notify({ title: "Transaction processing...", message: "Please wait while your transaction is processed.", processing: true });
      await waitForPendingSync();
      await syncOfflineBuffer();
      if (borrower.value) {
        checkedOutItem.value = await fetchCheckedOutItem(borrower.value.id);
      }
    }

    const returnCount = barcodes.value.filter(item => isReturn(item.barcode)).length;
    const checkoutCount = barcodes.value.length - returnCount;
    const submitResult = await submitCheckoutReturn(
      {
        borrower_id: borrowerId.value.trim(),
        item_barcodes: barcodes.value.map((item) => item.barcode),
        action_type: "auto",
      },
      {
        borrower: borrower.value,
        items: barcodes.value.map((item) => {
          const returning = isReturn(item.barcode);
          return {
            item: {
              ...item,
              checked_out_by: item.checked_out_by ?? (returning ? borrower.value?.id ?? null : null),
            },
            intent: returning ? "return" as const : "checkout" as const,
          };
        }),
      },
    );
    if (submitResult.buffered) {
      const bufferedCount = submitResult.queuedCount;
      const skippedBarcodes = [...new Set(submitResult.skippedBarcodes)];
      const hasSkippedItems = skippedBarcodes.length > 0;
      const queuedItemCount = submitResult.queuedItemCount;
      capturePostHogEvent("checkout_transaction_buffered", {
        buffered_count: bufferedCount,
        processed_item_count: submitResult.processedItemCount,
        queued_item_count: queuedItemCount,
        skipped_item_count: skippedBarcodes.length,
      });
      receipt.value = null;
      barcodeInput.value = "";
      const summaryParts = [];
      if (submitResult.processedItemCount > 0) {
        summaryParts.push(`${submitResult.processedItemCount} processed`);
      }
      summaryParts.push(`${queuedItemCount} saved for sync`);

      if (hasSkippedItems) {
        conflicts.value = skippedBarcodes;
        barcodes.value = barcodes.value.filter(item => skippedBarcodes.includes(item.barcode));
        retry.value = true;
        notify({ title: "Some items need attention.", message: summaryParts.join(" · ") + ". " + formatSkippedBarcodeConflictMessage(skippedBarcodes), error: true });
      } else {
        clearTransaction();
        notify({ title: "Transaction saved for sync.", message: summaryParts.join(" · ") });
      }
      return;
    }
    const borrowerSnapshot = borrower.value;
    const itemsSnapshot = barcodes.value.map((item) => {
      const wasReturn = isReturn(item.barcode);
      return {
        name: item.name,
        barcode: item.barcode,
        action: wasReturn ? "return" : "checkout",
      } as { name: string; barcode: string; action: "checkout" | "return" };
    });
    const auth = getAuthState();
    receipt.value = {
      timestamp: new Date().toISOString(),
      borrowerUsername: borrowerSnapshot?.username ?? "Unknown",
      borrowerId: borrowerSnapshot?.borrower_id ?? borrowerId.value.trim(),
      workspaceId: auth.workspaceContextId,
      operatorEmail: auth.email ?? "Unknown",
      checkouts: checkoutCount,
      returns: returnCount,
      items: itemsSnapshot,
    };
    capturePostHogEvent("checkout_transaction_completed", {
      checkout_count: checkoutCount,
      return_count: returnCount,
      item_count: checkoutCount + returnCount,
    });
    const summary = totals.value;
    clearTransaction();
    notify({
      title: "Transaction complete.",
      message: summary,
      action: "receipt",
    });
  } catch (err) {
    capturePostHogException(err);
    capturePostHogEvent("checkout_transaction_failed", { error_code: getPostHogErrorCode(err) });
    retry.value = true;
    const skipped = confirmedSkips(err);
    if (skipped.length) {
      const processed = barcodes.value.length - skipped.length;
      conflicts.value = skipped;
      barcodes.value = barcodes.value.filter(item => skipped.includes(item.barcode));
      let message = formatSkippedBarcodeConflictMessage(skipped);
      if (processed) {
        message = `${processed} processed. ${message}`;
        try {
          checkedOutItem.value = await fetchCheckedOutItem(borrower.value.id);
        } catch {
          message += " The current loans could not be refreshed.";
        }
      }
      notify({ title: "Some items need attention.", message, error: true });
    } else {
      notify({ title: "Transaction failed.", message: toUserFacingErrorMessage(err, "Request failed."), error: true });
    }
  } finally {
    isSubmitting.value = false;
    await nextTick();
    focusScan();
  }
}

const handleOnline = () => {
  void syncOfflineBuffer();
};

onMounted(() => {
  preloadImages([lightBrandLogoUrl, darkBrandLogoUrl]);

  const syncTheme = () => {
    themeMode.value = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  };

  void nextTick(focusScan);
  syncTheme();
  themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  window.addEventListener("keydown", handleShortcut);
  window.addEventListener("online", handleOnline);
  void syncOfflineBuffer();
});

onUnmounted(() => {
  clearTimeout(highlightTimer);
  window.removeEventListener("keydown", handleShortcut);
  window.removeEventListener("online", handleOnline);
  if (themeObserver) {
    themeObserver.disconnect();
    themeObserver = null;
  }
});
</script>

<style scoped>
@media (max-width: 760px), (any-pointer: coarse) {
  :global(html:has(.checkout-page)) { zoom: 100%; }
}
.checkout-page {
  color: var(--text);
  font-size: 14px;
  letter-spacing: -.015em;
  padding-bottom: 28px;
}
/* Leave room to scroll the last action above a fixed offline notice on small screens. */
:global(.checkout-page ~ .offline-pack-prompt),
:global(.checkout-page ~ .offline-pack-ready-toast) {
  box-sizing: border-box;
  width: min(390px, 100vw - 48px);
  min-width: 0;
  font-size: 14px;
}
@media (max-width: 860px), (max-height: 760px) {
  .checkout-page:has(~ :is(.offline-pack-prompt, .offline-pack-ready-toast)) {
    padding-bottom: 220px;
  }
}
:global(.checkout-page ~ .offline-pack-prompt button) {
  border-radius: 11px;
  min-height: 38px;
  font-size: 14px;
}
.checkout-brand-logo { display: block; height: 56px; margin-left: -10px; }
h1 { font-size: 26px; font-weight: 600; line-height: 1.25; letter-spacing: -.04em; margin: 16px 0 30px; }
h2, label { display: block; margin: 0 0 10px; font-size: 14px; line-height: 20px; font-weight: 600; }
h2:not(:first-child) { margin-top: 28px; }
h2 span, small, .muted { color: var(--muted); font-variant-numeric: tabular-nums; }
h2 span { margin-left: 5px; font-size: 12px; font-weight: 500; }
small { font-size: 12px; }
.muted { margin: 0; font-size: 13px; }
.desk { max-width: 640px; }
.loaded {
  max-width: none;
  display: grid;
  position: relative;
  grid-template-columns: 30% minmax(0, 1fr);
  gap: 8%;
}
.loaded::before {
  content: "";
  position: absolute;
  inset: 0 auto 0 34%;
  width: 1px;
  background: var(--border);
  opacity: .65;
}
.loaded section { display: flex; flex-direction: column; min-height: 396px; min-width: 0; }
.identity, .scan-row, .summary, .item-row, .dialog-actions, .item-name {
  display: flex;
  align-items: center;
  gap: 10px;
}
.identity, .summary { justify-content: space-between; }
.identity strong, .identity small { display: block; width: fit-content; }
.identity strong { font-size: 16px; font-weight: 600; }
.checkout-borrower-summary, .item-name, .loan, .toast-body, dialog p { overflow-wrap: anywhere; }
ul { list-style: none; margin: 0; padding: 0; }
.loans { max-height: clamp(250px, 100dvh - 430px, 560px); overflow: auto; }
.loan { display: block; width: fit-content; line-height: 30px; }
.scan-field { flex: 1; min-width: 0; }
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  letter-spacing: -.012em;
  transition: background-color 100ms, border-color 100ms;
}
button:not(.toast-action-button) {
  min-height: 36px;
  padding: 0 14px;
  font-size: 14px;
  border-radius: 11px;
  line-height: 1;
}
button span { text-box: trim-both cap alphabetic; }
button:hover:not(:disabled) { transform: none; }
button:disabled { cursor: default; opacity: .5; }
button.button-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--button-primary-bg) 91%, var(--button-primary-text));
}
button.quiet {
  min-height: 30px;
  margin-right: -10px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
  background: transparent;
  border-color: transparent;
}
button.quiet:hover:not(:disabled) { background: var(--surface-2); border-color: transparent; color: var(--text); }
button.camera { margin: 8px 0 0 -10px; gap: 7px; }
button.camera svg { width: 16px; height: 16px; }
kbd {
  font: 500 11px/1.25 Inter, sans-serif;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 5px;
  white-space: nowrap;
}
.batch {
  max-height: clamp(176px, 100dvh - 540px, 440px);
  overflow: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}
.item-row { position: relative; isolation: isolate; padding: 12px 12px 12px 6px; min-height: 30px; }
.item-row + .item-row { border-top: 1px solid color-mix(in srgb, var(--border) 56%, transparent); }
.item-row::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: 8px;
  background: var(--surface-2);
  opacity: 0;
  transition: opacity 210ms ease-out, background-color 0s 210ms;
}
.item-row.problem::before { background: color-mix(in srgb, var(--danger) 6%, transparent); }
.item-row:is(.recent,.problem)::before { opacity: 1; transition: opacity 110ms ease-out; }
@starting-style { .item-row:is(.recent,.problem)::before { opacity: 0; } }
.item-name { flex: 1; min-width: 0; flex-wrap: wrap; align-items: baseline; font-weight: 500; }
.item-name small { font-weight: 400; }
.item-row button:hover:not(:disabled) { color: var(--danger); }
.tag-return, .tag-checkout { display: inline-flex; gap: 4px; align-items: center; font-size: 13px; font-weight: 500; }
.tag-checkout { color: var(--success); }
:global(html[data-theme="dark"] .checkout-page .tag-return) { color: #efa65d; }
svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linejoin: round; stroke-linecap: round; }
.summary { margin-top: auto; flex-wrap: wrap; padding-top: 18px; border-top: 1px solid var(--border); }
dialog {
  box-sizing: border-box;
  width: min(424px, 100vw - 32px);
  padding: 24px;
  border-radius: 16px;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: 0 12px 48px #0002;
}
dialog::backdrop { background: rgb(16 16 16 / .34); }
dialog h2 { font-size: 19px; line-height: 24px; letter-spacing: -.03em; }
dialog p { font-size: 14px; line-height: 1.55; margin: 10px 0 24px; color: var(--muted); }
.dialog-actions { justify-content: flex-end; }
.toast { box-sizing: border-box; max-width: min(420px, 100vw - 48px); font-size: 15px; }
/* The fixed offline notices must not cover camera controls or transaction feedback. */
:global(body:has(.checkout-scanner) .checkout-page ~ :is(.offline-pack-prompt, .offline-pack-ready-toast)),
:global(.checkout-page:has(> .toast) ~ :is(.offline-pack-prompt, .offline-pack-ready-toast)) {
  visibility: hidden;
}
.toast.actionable { animation-delay: 0s, 8s; }
.toast.actionable:is(:hover,:focus-within) { animation-play-state: running, paused; }
@media (prefers-reduced-motion: reduce) {
  button, .item-row::before { transition: none; }
  .toast { transform: none; opacity: 1; animation-name: none, toast-out; animation-duration: 0s, 1ms; }
  .toast.toast-persist { animation: none; }
}
@media (max-width: 860px) {
  .loaded { display: block; }
  .loaded::before, aside h2:first-child { display: none; }
  aside h2:not(:first-child) { margin: 16px 0 4px; font-size: 13px; color: var(--muted); }
  .loans { max-height: 128px; }
  .loan { line-height: 21px; font-size: 13px; }
  .batch { max-height: clamp(150px, 32dvh, 340px); }
  .loaded section { min-height: 0; }
  .loaded section h2 { margin-top: 18px; }
  .summary { margin-top: 12px; padding-top: 12px; }
  .item-row { padding-block: 7px; }
  aside { margin-bottom: 18px; }
  :global(.checkout-page ~ .offline-pack-prompt),
  :global(.checkout-page ~ .offline-pack-ready-toast) {
    right: 16px;
    bottom: 16px;
    width: min(390px, 100vw - 32px);
    padding: 12px 14px;
    max-height: min(35dvh - 24px, 152px);
    overflow: auto;
  }
}
@media (max-width: 760px) {
  .checkout-page { margin-inline: -12px; }
  h1 { font-size: 23px; margin: 10px 0 24px; }
  .scan-row, .summary { flex-direction: column; align-items: stretch; }
  .scan-field { flex: auto; }
  .checkout-page:has(~ :is(.offline-pack-prompt, .offline-pack-ready-toast)) .summary {
    bottom: min(35dvh, 176px);
  }
  .item-row { gap: 6px; }
  .item-name { display: block; }
  .item-name small { display: block; }
  .summary { position: sticky; bottom: 0; background: var(--page-bg); padding-bottom: 10px; }
}
@media (max-width: 400px) {
  .dialog-actions { flex-direction: column; align-items: stretch; }
  .toast-action-button { flex-wrap: wrap; }
}
</style>
