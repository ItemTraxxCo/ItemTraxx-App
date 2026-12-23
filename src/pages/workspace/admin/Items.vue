<template>
  <ConfirmAction ref="confirmation" />
  <ExportDialog :count="filteredItem.length" :loading="isLoading" :error="error || ''" @csv="exportCsv" @pdf="exportPdf" />
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="spread">
        <h1>Items</h1>
        <div class="admin-toolbar-actions">
          <RouterLink v-if="layoutConfig?.flags.value?.enable_bulk_item_import !== false" class="button-link" :to="managerPath('/item-import')">Bulk import</RouterLink>
          <button v-if="!archives" :aria-pressed="bulkMode" @click="toggleBulkMode">{{ bulkMode ? "Done" : "Select" }}</button>
          <button v-if="!archives" @click="router.replace({query:{...route.query,export:'1'}})">Export</button>
          <button class="button-primary" aria-label="+ Add item" @click="creating=true"><Glyph name="plus" /> Add item</button>
        </div>
      </div>
      <p class="directory-count">{{ isLoading ? "…" : items.length }} active · {{ isLoadingArchived ? "…" : archivedItem.length }} archived</p>
    </div>

    <div v-if="creating" class="modal-backdrop" @click.self="cancelCreate" @keydown.esc="cancelCreate">
     <div class="modal creation" role="dialog" aria-modal="true" aria-labelledby="create-title">
      <div class="spread"><h2 id="create-title">Add item</h2><button aria-label="Close" class="quiet" @click="cancelCreate"><Glyph name="close"/></button></div>
      <form class="form" novalidate :class="{attempted}" @submit.prevent="attempted=true;handleCreate()">
        <label>
          Name
          <TextField autofocus v-model="name" label="Item name" placeholder="Item name" :invalid="attempted && !name.trim()" />
        </label>
        <div class="barcode-field">
          Barcode
          <div class="barcode-entry">
            <TextField v-model="barcode" label="Barcode" placeholder="Barcode" :invalid="attempted && !barcode.trim()" />
            <button type="button" aria-label="Use device camera to scan barcode" title="Use device camera to scan barcode"
              @click="openScanner('admin_item_create')"><Glyph name="camera"/></button>
          </div>
        </div>
        <label>
          Serial number
          <TextField v-model="serialNumber" label="Serial number" placeholder="Optional serial number" />
        </label>
        <label>
          Notes
          <textarea
            v-model="notes"
            data-session-replay-mask
            rows="3"
            placeholder="Optional notes"
            maxlength="500"
          ></textarea>
          <div class="muted form-help-row">
            <span>{{ notes.length }} / 500</span>
          </div>
        </label>
        <TenantAccessPicker :class="{missing: attempted && (!accessMode || (accessMode==='restricted'&&!selectedProfileIds.length))}"
          v-if="!isIndividualAccount"
          v-model:access-mode="accessMode"
          v-model:selected-ids="selectedProfileIds"
          :accounts="tenantAccounts"
        />
        <div class="form-actions">
          <button type="button" :disabled="isSaving" @click="cancelCreate">Cancel</button>
          <button type="submit" class="button-primary" :disabled="isSaving">Add item</button>
        </div>
      </form>
     </div>
    </div>
    <div>
      <p v-if="error" class="error" v-app-toast-error="{ suppressMessage: toastMessage }">{{ error }}</p>
      <p v-if="success" class="success" v-app-toast-message>{{ success }}</p>
    </div>
    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
      <div v-if="toastActionLabel" class="toast-actions">
        <button type="button" class="toast-action-button" @click="runToastAction">
          {{ toastActionLabel }}
        </button>
      </div>
    </div>

      <div class="form-grid-2 directory-filters">
        <label>
          <TextField v-model="searchQuery" label="Search items" placeholder="Search items" />
        </label>
        <label>
          <select aria-label="Filter status" v-model="statusFilter">
            <option value="all">All statuses</option>
            <option v-for="option in statusOptions" :key="option" :value="option">
              {{ formatItemStatus(option) }}
            </option>
          </select>
        </label>
        <RouterLink class="button-link" :to="archives ? route.path : {path:route.path,query:{archives:'1'}}">
          {{ archives ? "Show active" : "Show archived" }}
        </RouterLink>
      </div>
    <div v-if="!archives" class="card admin-section-card directory-list">
      <div v-if="bulkMode && selectedItemIds.size > 0" class="bulk-action-bar">
        <span>{{ selectedItemIds.size }} selected</span>
        <button v-if="!isIndividualAccount" type="button" @click="openBulkAccessModal">Change tenant account access</button>
        <select v-model="bulkStatusValue">
          <option value="">Change status…</option>
          <option v-for="option in editableStatusOptions" :key="option" :value="option">{{ formatItemStatus(option) }}</option>
        </select>
        <button type="button" :disabled="!bulkStatusValue || isSaving" @click="applyBulkStatus">Apply status</button>
        <button type="button" :disabled="isSaving" @click="applyBulkArchive">Archive selected</button>
      </div>

      <p class="visually-hidden" role="status">Showing {{ filteredItem.length }} of {{ items.length }} items.</p>
      <div class="table-wrap">
      <table class="table" :class="{'inventory-columns':isIndividualAccount && !bulkMode}">
        <thead>
          <tr>
            <th v-if="bulkMode">
              <input
                type="checkbox"
                :checked="allFilteredSelected"
                @change="toggleSelectAll"
                aria-label="Select all items"
                :disabled="isLoading"
              />
            </th>
            <th>Item</th>
            <th>Barcode</th>
            <th>Status</th>
            <th>Borrower</th>
            <th>Serial</th>
            <th>Notes</th>
            <th v-if="!isIndividualAccount">Tenant Accounts</th>
          </tr>
        </thead>
        <LoadingRows v-if="isLoading" :rows="6" :columns="(isIndividualAccount ? 6 : 7) + Number(bulkMode)" label="Loading items" />
        <tbody v-else>
          <tr v-for="(item, index) in filteredItem" :key="item.id" :data-record="item.id" tabindex="0"
            @keydown.space.self.prevent="!bulkMode && openDetails(item)"
            @keydown.enter.self="!bulkMode && openDetails(item)"
            @click="!bulkMode && !($event.target as Element).closest('button,input,a') && openDetails(item)">
            <td v-if="bulkMode">
              <input
                type="checkbox"
                :checked="selectedItemIds.has(item.id)"
                @click="toggleItemSelection(item.id, index, $event)"
                :aria-label="`Select ${item.name}`"
              />
            </td>
            <td>{{ item.name }}</td>
            <td>{{ item.barcode }}</td>
            <td><span class="status-label" :class="item.status">{{ formatItemStatus(item.status) }}</span></td>
            <td data-session-replay-mask>
              <span class="loan-holder">{{ item.checked_out_by ? borrowerNames.get(item.checked_out_by) || "—" : "—" }}</span>
            </td>
            <td>
              <span class="serial-number">
                {{ item.serial_number || "—" }}
              </span>
            </td>
            <td class="item-notes-cell" data-session-replay-mask>{{ item.notes || "—" }}</td>
            <td v-if="!isIndividualAccount">
              <span class="scoped-accounts-cell" data-session-replay-mask :title="scopedAccountsTitle(item)">
                {{ scopedAccountsLabel(item) }}
              </span>
            </td>
          </tr>
          <tr v-if="!error && filteredItem.length === 0">
            <td :colspan="(isIndividualAccount ? 6 : 7) + (bulkMode ? 1 : 0)" class="muted">
              {{ items.length ? "No items match your current search or filters." : "No items have been added yet." }}
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </div>

    <Dialog v-if="confirmReturn && selectedItem" title="Return this item?" @close="confirmReturn=false">
     <p>Returning <strong>{{selectedItem.name}}</strong> ({{selectedItem.barcode}}) will remove it from
       {{ (selectedItem.checked_out_by && borrowerNames.get(selectedItem.checked_out_by)) ? borrowerNames.get(selectedItem.checked_out_by) + '’s' : 'the current' }}
       checkout and make it available again.</p>
     <div class="mgr-actions"><button autofocus @click="confirmReturn=false">Cancel <kbd>Esc</kbd></button><button class="button-primary" :disabled="isSaving" @click="returnItem(selectedItem)">Return item</button></div>
    </Dialog>
    <div v-if="showDetailsModal && selectedItem" v-show="!confirmReturn" class="modal-backdrop" @click.self="closeDetails" @keydown.esc="closeDetails">
      <div class="modal item-detail" :class="{creation:isModalEditing}" role="dialog" aria-label="Item details" aria-modal="true" data-session-replay-mask>
        <div class="spread"><h2 v-if="isModalEditing">Edit item</h2>
          <template v-else>
            <h2 class="visually-hidden">Item details</h2>
            <span class="status-label" :class="selectedItem.status">{{ formatItemStatus(selectedItem.status) }}</span>
          </template><button class="quiet" @click="closeDetails" aria-label="Close"><Glyph name="close"/></button></div>
        <template v-if="!isModalEditing">
          <h3 class="item-name">{{selectedItem.name}}</h3>
          <dl class="facts">
            <dt>Barcode</dt><dd>{{selectedItem.barcode}}</dd>
            <dt>Serial number</dt><dd>{{selectedItem.serial_number||'Not recorded'}}</dd>
            <template v-if="selectedItem.status==='checked_out' && selectedItem.checked_out_by">
              <dt>Borrower</dt><dd>{{ borrowerNames.get(selectedItem.checked_out_by) || '—' }}</dd>
            </template>
            <template v-if="!isIndividualAccount"><dt>Tenant accounts</dt><dd>{{scopedAccountsTitle(selectedItem)}}</dd></template>
            <template v-if="selectedItem.notes"><dt>Notes</dt><dd class="item-notes-readonly" data-session-replay-mask>{{selectedItem.notes}}</dd></template>
          </dl>
          <RouterLink class="record" v-if="!['checked_out','available'].includes(selectedItem.status)&&layoutConfig?.flags.value?.enable_status_tracking!==false"
            @click="rememberItem(selectedItem)" :to="{path:managerPath('/item-status'),query:{detail:selectedItem.id,origin:'items'}}">Open in Item status ↗</RouterLink>
          <RouterLink v-if="route.query.detail && !route.query.origin" class="record" :to="{path:route.path,query:{focus:selectedItem.id}}" @click="showDetailsModal=false">Open in Items ↗</RouterLink>
          <HistoryLinks :item="selectedItem.id" :current="selectedItem.status==='checked_out'?selectedItem.checked_out_by:null"/>

        </template>
        <template v-else>
        <div class="form">
          <label>
            Name
            <TextField autofocus v-model="editName" label="Name" placeholder="Name" />
          </label>
          <div class="barcode-field">
            Barcode
            <div class="barcode-entry">
              <TextField v-model="editBarcode" label="Barcode" placeholder="Barcode" />
              <button type="button" aria-label="Use device camera to scan barcode" title="Use device camera to scan barcode"
                @click="openScanner('admin_item_edit')"><Glyph name="camera"/></button>
            </div>
          </div>
          <label>
            Serial number
            <input
              :value="selectedItem.serial_number || '-'"
              type="text"
              readonly
              disabled
              class="field-plain field-disabled"
              title="Serial numbers can't be edited here. Contact support with the current serial number, barcode, and requested change."
            />
          </label>
          <p class="muted" v-if="editStatus==='checked_out'">Checked out · Return this item to change its status.</p>
          <label v-else>
            Status
            <select v-model="editStatus">
              <option v-for="option in editableStatusOptions" :key="option" :value="option">
                {{ formatItemStatus(option) }}
              </option>
            </select>
          </label>

          <label>
            Notes
            <textarea
              v-model="editNotes"
              class="item-notes-input"
              data-session-replay-mask
              rows="3"
              maxlength="500"
              placeholder="Optional notes"
            ></textarea>
            <div class="muted form-help-row">
              <span>{{ editNotes.length }} / 500</span>
            </div>
          </label>


          <TenantAccessPicker
            v-if="!isIndividualAccount"
            v-model:access-mode="editAccessMode"
            v-model:selected-ids="editSelectedProfileIds"
            :accounts="tenantAccounts"
          />
        </div>
        </template>
        <div class="mgr-actions">
          <button
            v-if="!isModalEditing"
            type="button"
            @click="startEdit(selectedItem)"
          >
            Edit item
          </button>
          <template v-else>
            <button type="button" :disabled="isSaving" @click="cancelEdit">Cancel</button>
            <button class="button-primary" type="button" :disabled="isSaving" @click="saveModalEdit">Save changes</button>
          </template>
          <button v-if="!isModalEditing" type="button" :disabled="isSaving" @click="removeItem(selectedItem)">Archive item</button>
          <button v-if="!isModalEditing && selectedItem.status==='checked_out'" class="button-primary" @click="confirmReturn=true">
            <Glyph name="back"/> Return item
          </button>
        </div>
      </div>
    </div>

    <div v-if="!isIndividualAccount && showBulkAccessModal" class="modal-backdrop">
      <div class="modal">
        <h2>Change tenant account access</h2>
        <p class="admin-section-copy">Applies to {{ selectedItemIds.size }} selected item(s).</p>
        <TenantAccessPicker
          v-model:access-mode="bulkAccessMode"
          v-model:selected-ids="bulkAccessProfileIds"
          :accounts="tenantAccounts"
        />
        <div class="admin-actions">
          <button type="button" class="link" :disabled="!bulkAccessMode || isSaving" @click="applyBulkAccess">
            Apply
          </button>
          <button type="button" class="link" @click="showBulkAccessModal = false">Cancel</button>
        </div>
      </div>
    </div>

    <div v-if="archives" class="card admin-section-card directory-list">
      <div class="admin-section-header">
        <div>
          <h2 id="archives" tabindex="-1">Archived Items</h2>
          <p class="admin-section-copy">Archived items can be restored when needed.</p>
        </div>
      </div>
      <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Barcode</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <LoadingRows v-if="isLoadingArchived" :rows="4" :columns="4" label="Loading archived items" />
        <tbody v-else>
          <tr v-for="item in filteredArchives" :key="item.id" :data-record="item.id" tabindex="-1">
            <td>{{ item.name }}</td>
            <td>{{ item.barcode }}</td>
            <td><span class="status-label" :class="item.status">{{ formatItemStatus(item.status) }}</span></td>
            <td>
              <button type="button" class="link" :disabled="isSaving" @click="handleRestore(item)">
                Restore
              </button>
            </td>
          </tr>
          <tr v-if="filteredArchives.length === 0">
            <td colspan="4" class="muted">No matching archived items.</td>
          </tr>
        </tbody>
      </table>
      </div>
    </div>

    <CameraBarcodeScannerModal
      v-model="scannerOpen"
      :mode="scannerMode"
      :title="scannerTitle"
      :auto-close-on-scan="false"
      @scanned="handleScannerScan"
    />
  </div>
</template>

<script setup lang="ts">
import Glyph from "../../../components/manager/Glyph.vue";
import { fetchBorrowers } from "../../../services/borrowerService";
import { borrowerDisplayName } from "../../../utils/borrowerName";
import ConfirmAction from "../../../components/manager/ConfirmAction.vue";
const confirmation = ref<InstanceType<typeof ConfirmAction>>();
import TextField from "../../../components/manager/TextField.vue";
import ExportDialog from "../../../components/manager/ExportDialog.vue";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import HistoryLinks from "../../../components/manager/HistoryLinks.vue";
import { useRecordJump, useListTools } from "../../../components/manager/navigation";
const route = useRoute();
const archives = computed(() => route?.query?.archives === "1");
const router = useRouter();
import CameraBarcodeScannerModal from "../../../components/CameraBarcodeScannerModal.vue";
import LoadingRows from "../../../components/manager/LoadingRows.vue";
import TenantAccessPicker from "../../../components/app/TenantAccessPicker.vue";
import { getAuthState } from "../../../store/authState";
import { formatItemStatus, ITEM_STATUS_OPTIONS } from "../../../utils/itemStatus";
import {
  createItem,
  deleteItem,
  fetchDeletedItem,
  fetchItemAccessGrantProfiles,
  fetchItemAccessGrants,
  fetchItem,
  restoreItem,
  updateItem,
  type ItemRecord,
} from "../../../services/itemService";
import { exportRowsToCsv, exportRowsToPdf } from "../../../services/exportService";
import { sanitizeInput } from "../../../utils/inputSanitizer";
import { toUserFacingErrorMessage } from "../../../services/appErrors";
import type { ScannerMode, ScannerScanEvent } from "../../../types/cameraScanner";
import { capturePostHogEvent } from "../../../services/posthogService";
import { listTenantAccounts } from "../../../services/workspaceAdminManageService";
import { useManagerContext } from "../../../composables/useManagerContext";

const { isIndividualAccount, managerRoot, managerPath } = useManagerContext();

const items = ref<ItemRecord[]>([]);
const archivedItem = ref<ItemRecord[]>([]);
const isLoading = ref(true);
const isLoadingArchived = ref(true);
const isSaving = ref(false);
const error = ref("");
const success = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const toastActionLabel = ref("");
const toastAction = ref<(() => Promise<void>) | null>(null);
const showDetailsModal = ref(false);
const selectedItem = ref<ItemRecord | null>(null);
const isModalEditing = ref(false);

const name = ref("");
const barcode = ref("");
const serialNumber = ref("");
const notes = ref("");
const accessMode = ref<"" | "all" | "restricted">(isIndividualAccount.value ? "all" : "");
const selectedProfileIds = ref<string[]>([]);
const tenantAccounts = ref<Array<{id:string;auth_email:string}>>([]);
const searchQuery = ref("");
const statusFilter = ref(String(route?.query?.status||"all"));
const statusOptions = ITEM_STATUS_OPTIONS;
const editableStatusOptions = statusOptions.filter((option) => option !== "checked_out");
const editName = ref("");
const editBarcode = ref("");
const editStatus = ref<string>(statusOptions[0] ?? "available");
const editNotes = ref("");
const editAccessMode = ref<"" | "all" | "restricted">("all");
const editSelectedProfileIds = ref<string[]>([]);
const bulkMode = ref(route?.query?.bulk==="1");
const selectedItemIds = ref<Set<string>>(new Set());
const lastSelectedIndex = ref<number | null>(null);
const bulkStatusValue = ref("");
const showBulkAccessModal = ref(false);
const bulkAccessMode = ref<"" | "all" | "restricted">("");
const bulkAccessProfileIds = ref<string[]>([]);
const scannerOpen = ref(false);
const scannerMode = ref<ScannerMode>("admin_item_create");
let toastTimer: number | null = null;

const scannerTitle = computed(() =>
  scannerMode.value === "admin_item_edit" ? "Scan item barcode for edit" : "Scan item barcode"
);

const filterItems = (rows: ItemRecord[]) => {
  const query = searchQuery.value.trim().toLowerCase();
  const status = statusFilter.value;
  return rows.filter((item) => {
    if (status !== "all" && item.status !== status) {
      return false;
    }
    if (!query) {
      return true;
    }
    const haystack = [
      item.name,
      item.barcode,
      item.serial_number ?? "",
      item.status,
      formatItemStatus(item.status),
      item.notes ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
};
const filteredItem = computed(() => filterItems(items.value));
const filteredArchives = computed(() => filterItems(archivedItem.value));

const allFilteredSelected = computed(
  () => filteredItem.value.length > 0 && filteredItem.value.every((item) => selectedItemIds.value.has(item.id))
);

const toggleBulkMode = () => {
  bulkMode.value = !bulkMode.value;
  selectedItemIds.value = new Set();
  lastSelectedIndex.value = null;
};

const toggleSelectAll = () => {
  selectedItemIds.value = allFilteredSelected.value
    ? new Set()
    : new Set(filteredItem.value.map((item) => item.id));
};

const toggleItemSelection = (id: string, index: number, event: MouseEvent) => {
  const next = new Set(selectedItemIds.value);
  if (event.shiftKey && lastSelectedIndex.value !== null) {
    const [start, end] = [lastSelectedIndex.value, index].sort((a, b) => a - b);
    for (let i = start; i <= end; i++) {
      const key = filteredItem.value[i]?.id;
      if(key) {
        if (selectedItemIds.value.has(id)) next.delete(key)
        else next.add(key)
      }
    }
  } else if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  selectedItemIds.value = next;
  lastSelectedIndex.value = index;
};

const openBulkAccessModal = () => {
  bulkAccessMode.value = "";
  bulkAccessProfileIds.value = [];
  showBulkAccessModal.value = true;
};

const applyBulkAccess = async () => {
  const accessMode = bulkAccessMode.value;
  if (accessMode !== "all" && accessMode !== "restricted") return;
  isSaving.value = true;
  try {
    for (const item of items.value.filter((row) => selectedItemIds.value.has(row.id))) {
      const updated = await updateItem({
        id: item.id,
        name: item.name,
        barcode: item.barcode,
        status: item.status,
        notes: item.notes ?? "",
        access_mode: accessMode,
        profile_ids: bulkAccessProfileIds.value,
      });
      items.value = items.value.map((row) => (row.id === updated.id ? updated : row));
    }
    success.value = "Tenant account access updated.";
    showToast("Access updated", "Tenant account access updated for the selected items.");
    showBulkAccessModal.value = false;
    selectedItemIds.value = new Set();
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to update tenant account access.");
    showToast("Update failed", error.value);
  } finally {
    isSaving.value = false;
  }
};

const applyBulkStatus = async () => {
  if (!bulkStatusValue.value) return;
  isSaving.value = true;
  try {
    for (const item of items.value.filter((row) => selectedItemIds.value.has(row.id))) {
      const updated = await updateItem({
        id: item.id,
        name: item.name,
        barcode: item.barcode,
        status: bulkStatusValue.value,
        notes: item.notes ?? "",
        access_mode: item.access_mode ?? "all",
        profile_ids: [],
      });
      items.value = items.value.map((row) => (row.id === updated.id ? updated : row));
    }
    success.value = "Status updated.";
    showToast("Status updated", "Status updated for the selected items.");
    bulkStatusValue.value = "";
    selectedItemIds.value = new Set();
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to update status.");
    showToast("Update failed", error.value);
  } finally {
    isSaving.value = false;
  }
};

const applyBulkArchive = async () => {
  const targets = items.value.filter((row) => selectedItemIds.value.has(row.id));
  if (targets.length === 0) return;
  const confirmed = await confirmation.value?.ask("Archive", `Archive ${targets.length} selected item(s)? You can restore them later.`);
  if (!confirmed) return;
  isSaving.value = true;
  try {
    for (const item of targets) {
      await deleteItem(item.id);
      items.value = items.value.filter((row) => row.id !== item.id);
      archivedItem.value = [item, ...archivedItem.value];
    }
    success.value = "Selected items archived.";
    showToast("Items archived", `${targets.length} item(s) archived.`);
    selectedItemIds.value = new Set();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Unable to archive selected items.";
    showToast("Archive failed", error.value);
  } finally {
    isSaving.value = false;
  }
};

const showToast = (title: string, message: string) => {
  toastTitle.value = title;
  toastMessage.value = message;
  toastActionLabel.value = "";
  toastAction.value = null;
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastTimer = null;
  }, 4000);
};

const showToastWithAction = (
  title: string,
  message: string,
  actionLabel: string,
  action: () => Promise<void>
) => {
  toastTitle.value = title;
  toastMessage.value = message;
  toastActionLabel.value = actionLabel;
  toastAction.value = action;
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastActionLabel.value = "";
    toastAction.value = null;
    toastTimer = null;
  }, 7000);
};

const runToastAction = async () => {
  if (!toastAction.value) return;
  const callback = toastAction.value;
  toastAction.value = null;
  toastActionLabel.value = "";
  await callback();
};

const showDuplicateBarcodeToast = () => {
  showToast(
    "Unable to add item.",
    "Check barcode and make sure it does not match another item's barcode. If you believe this is an error, please contact support."
  );
};

const openScanner = (mode: ScannerMode) => {
  scannerMode.value = mode;
  scannerOpen.value = true;
};

const showInputLimitToast = () => {
  showToast(
    "Input limit reached.",
    "One or more fields are too long. Shorten the field that is too long and try again."
  );
};

const openDetails = (item: ItemRecord) => {
  selectedItem.value = item;
  showDetailsModal.value = true;
  isModalEditing.value = false;
};

import Dialog from "../../../components/manager/Dialog.vue"
import {useLayout} from "../../../components/manager/layout"
import {fetchItemByBarcode,submitCheckoutReturn} from "../../../services/checkoutService"
const layoutConfig=useLayout()
const borrowerNames = ref(new Map<string, string>());
const directoryAuth = getAuthState();
watch([items, () => directoryAuth.userId, () => directoryAuth.workspaceContextId, () => directoryAuth.isAuthenticated],
  async ([rows, user, workspace, signedIn], previous, cleanup) => {
    borrowerNames.value = new Map();
    if (!signedIn || user !== previous[1] || workspace !== previous[2]) return;
    const ids = new Set(rows.map(row => row.checked_out_by).filter(Boolean));
    if (!ids.size) return;
    let stale = false;
    cleanup(() => { stale = true; });
    try {
      const people = await fetchBorrowers();
      if (!stale) borrowerNames.value = new Map(people.filter(p => ids.has(p.id)).map(p => [p.id, borrowerDisplayName(p)]));
    } catch { /* Keep inventory usable when the borrower directory is unavailable. */ }
  });
watch(items, rows => {
  if (layoutConfig) layoutConfig.counts.box = rows.length;
});
function rememberItem(row: ItemRecord) {
  layoutConfig.itemReturn.value = {
    id: row.id, search: searchQuery.value, status: statusFilter.value, scroll: window.scrollY,
  };
}
const confirmReturn=ref(false)
async function returnItem(item:ItemRecord){
 isSaving.value=true
 try{
  const current=await fetchItemByBarcode(item.barcode)
  if(current.id!==item.id||current.status!=="checked_out"||current.checked_out_by!==item.checked_out_by)throw new Error()
  const result=await submitCheckoutReturn({borrower_id:"",item_barcodes:[item.barcode],action_type:"admin_return"},
   {borrower:null,items:[{item:{...current,checked_out_by:current.checked_out_by??null},intent:"quick_return"}]})
  if(result.buffered&&result.skippedBarcodes.length)throw new Error()
  showToast("Return",result.buffered?"Return queued for sync.":"Item returned.")
  closeDetails()
  if(!result.buffered)await loadItem()
 }catch{showToast("Return unavailable","Refresh the item and try again.")}
 finally{isSaving.value=false;confirmReturn.value=false}
}
const closeDetails = () => {
  confirmReturn.value=false
  if(route.query.origin==="home")router.back()
  else if(route.query.detail||route.query.edit)void router.replace({path:route.path})
  showDetailsModal.value = false;
  selectedItem.value = null;
  isModalEditing.value = false;
  editName.value = "";
  editBarcode.value = "";
  editStatus.value = statusOptions[0] ?? "available";
  editNotes.value = "";
};

const loadArchivedItem = async () => {
  isLoadingArchived.value = true;
  try {
    archivedItem.value = await fetchDeletedItem();
  } catch {
    archivedItem.value = [];
  } finally {
    isLoadingArchived.value = false;
  }
};

const itemAccessGrants = ref<Record<string, string[]>>({});

const loadItemAccessGrants = async () => {
  const restrictedIds = items.value.filter((row) => row.access_mode === "restricted").map((row) => row.id);
  if (restrictedIds.length === 0) {
    itemAccessGrants.value = {};
    return;
  }
  try {
    const grants = await fetchItemAccessGrants(restrictedIds);
    const map: Record<string, string[]> = {};
    for (const grant of grants) {
      (map[grant.item_id] ??= []).push(grant.profile_id);
    }
    itemAccessGrants.value = map;
  } catch {
    itemAccessGrants.value = {};
  }
};

const tenantAccountEmailById = computed(() => {
  const map = new Map<string, string>();
  for (const account of tenantAccounts.value) {
    map.set(account.id, account.auth_email);
  }
  return map;
});

const scopedAccountsLabel = (item: ItemRecord) => {
  if (item.access_mode !== "restricted") return "All";
  const ids = itemAccessGrants.value[item.id] ?? [];
  if (ids.length === 0) return "No tenant accounts";
  return ids.map((id) => tenantAccountEmailById.value.get(id) ?? id).join(", ");
};

const scopedAccountsTitle = (item: ItemRecord) => {
  if (item.access_mode !== "restricted") return "";
  return scopedAccountsLabel(item);
};

const loadItem = async () => {
  isLoading.value = true;
  error.value = "";
  try {
    items.value = await fetchItem();
    await loadItemAccessGrants();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Unable to load items. Please sign out completely and sign back in. If the issue persists, contact support.";
  } finally {
    isLoading.value = false;
  }
  await loadArchivedItem();
};

const exportRows = computed(() =>
  filteredItem.value.map((item) => ({ ...item, tenant_accounts: scopedAccountsLabel(item) }))
);

const exportCsv = () => {
  exportRowsToCsv(
    `item-${new Date().toISOString().slice(0, 10)}.csv`,
    ["name", "barcode", "serial_number", "status", "notes", "tenant_accounts"],
    exportRows.value
  );
};

const exportPdf = async () => {
  await exportRowsToPdf(
    `item-${new Date().toISOString().slice(0, 10)}.pdf`,
    "Item Export",
    ["name", "barcode", "serial_number", "status", "notes", "tenant_accounts"],
    exportRows.value
  );
};

const creating=ref(route?.query?.add==="1")
const attempted=ref(false)
function cancelCreate(){
 if(isSaving.value)return
 creating.value=false;attempted.value=false
 if(route?.query?.add)void router.replace({path:route.query.origin==="home" ? managerRoot.value : route.path})
}
const handleCreate = async () => {
  error.value = "";
  success.value = "";
  const nameSanitized = sanitizeInput(name.value, { maxLen: 120 });
  const barcodeSanitized = sanitizeInput(barcode.value, { maxLen: 64 });
  const serialSanitized = sanitizeInput(serialNumber.value, { maxLen: 64 });
  const notesSanitized = sanitizeInput(notes.value, { maxLen: 500 });

  name.value = nameSanitized.value;
  barcode.value = barcodeSanitized.value;
  serialNumber.value = serialSanitized.value;
  notes.value = notesSanitized.value;

  const inputError =
    nameSanitized.error ||
    barcodeSanitized.error ||
    serialSanitized.error ||
    notesSanitized.error;

  if (inputError) {
    error.value = inputError;
    showInputLimitToast();
    return;
  }
  if (!name.value.trim() || !barcode.value.trim()) {
    error.value = "Name and barcode fields cannot be blank.";
    return;
  }
  if (!accessMode.value || (accessMode.value === "restricted" && selectedProfileIds.value.length === 0)) { error.value = "Choose All Tenant Accounts or select at least one specific account."; return; }
  const normalizedBarcode = barcode.value.trim().toLowerCase();
  const isDuplicateBarcode = items.value.some(
    (item) => item.barcode.trim().toLowerCase() === normalizedBarcode
  );
  if (isDuplicateBarcode) {
    showDuplicateBarcodeToast();
    return;
  }

  const auth = getAuthState();
  if (!auth.workspaceContextId) {
    error.value = "Missing workspace context. Please sign out completely and sign back in.";
    return;
  }

  isSaving.value = true;
  try {
    const created = await createItem({
      workspace_id: auth.workspaceContextId,
      name: name.value.trim(),
      barcode: barcode.value.trim(),
      serial_number: serialNumber.value.trim(),
      status: "available",
      notes: notes.value.trim(),
      access_mode: isIndividualAccount.value ? "all" : accessMode.value,
      profile_ids: isIndividualAccount.value ? [] : selectedProfileIds.value,
    });
    capturePostHogEvent("item_item_created");
    creating.value=false;attempted.value=false;
    if(route?.query?.add)void router.replace({path:route.query.origin==="home" ? managerRoot.value : route.path})
    items.value = [created, ...items.value];
    name.value = "";
    barcode.value = "";
    serialNumber.value = "";
    notes.value = "";
    accessMode.value = isIndividualAccount.value ? "all" : "";
    selectedProfileIds.value = [];
    success.value = "Item added.";
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to create item.");
    const message = err instanceof Error ? err.message.toLowerCase() : "";
    if (message.includes("duplicate") || message.includes("already")) {
      showDuplicateBarcodeToast();
    } else if (message.includes("invalid request") || message.includes("characters or less")) {
      showInputLimitToast();
    }
  } finally {
    isSaving.value = false;
  }
};

const startEdit = async (item: ItemRecord) => {
  isModalEditing.value = true;
  editName.value = item.name;
  editBarcode.value = item.barcode;
  editStatus.value = item.status;
  editNotes.value = item.notes ?? "";
  editAccessMode.value = isIndividualAccount.value ? "all" : item.access_mode ?? "all";
  editSelectedProfileIds.value = [];
  if (editAccessMode.value === "restricted") {
    const grants = await fetchItemAccessGrantProfiles(item.id);
    editSelectedProfileIds.value = grants.map((grant) => grant.profile_id);
  }
};

const cancelEdit = () => {
  if (!selectedItem.value) return;
  isModalEditing.value = false;
  editName.value = selectedItem.value.name;
  editBarcode.value = selectedItem.value.barcode;
  editStatus.value = selectedItem.value.status;
  editNotes.value = selectedItem.value.notes ?? "";
};

const saveEdit = async (id: string) => {
  error.value = "";
  success.value = "";
  const nameSanitized = sanitizeInput(editName.value, { maxLen: 120 });
  const barcodeSanitized = sanitizeInput(editBarcode.value, { maxLen: 64 });
  const notesSanitized = sanitizeInput(editNotes.value, { maxLen: 500 });

  editName.value = nameSanitized.value;
  editBarcode.value = barcodeSanitized.value;
  editNotes.value = notesSanitized.value;

  const inputError = nameSanitized.error || barcodeSanitized.error || notesSanitized.error;

  if (inputError) {
    error.value = inputError;
    showInputLimitToast();
    return;
  }
  if (!editName.value.trim() || !editBarcode.value.trim()) {
    error.value = "Name and barcode fields cannot be blank.";
    return;
  }
  const accessMode = isIndividualAccount.value ? "all" : editAccessMode.value;
  if (!accessMode || (accessMode === "restricted" && editSelectedProfileIds.value.length === 0)) {
    error.value = "Choose All Tenant Accounts or select at least one specific account.";
    return;
  }
  isSaving.value = true;
  try {
    const previousStatus = selectedItem.value?.status ?? "";
    const updated = await updateItem({
      id,
      name: editName.value.trim(),
      barcode: editBarcode.value.trim(),
      status: editStatus.value,
      notes: editNotes.value.trim(),
      access_mode: accessMode,
      profile_ids: isIndividualAccount.value ? [] : editSelectedProfileIds.value,
    });
    items.value = items.value.map((item) => (item.id === id ? updated : item));
    selectedItem.value = updated;
    success.value = "Item updated.";
    isModalEditing.value = false;
    if (previousStatus && previousStatus !== updated.status) {
      showToastWithAction(
        "Item updated",
        `Status changed to ${updated.status}.`,
        "Undo status",
        async () => {
          const reverted = await updateItem({
            id: updated.id,
            name: updated.name,
            barcode: updated.barcode,
            status: previousStatus,
            notes: updated.notes ?? "",
            access_mode: editAccessMode.value || "all",
            profile_ids: editSelectedProfileIds.value,
          });
          items.value = items.value.map((item) =>
            item.id === reverted.id ? reverted : item
          );
          if (selectedItem.value?.id === reverted.id) {
            selectedItem.value = reverted;
          }
          success.value = "Status reverted.";
        }
      );
    }
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to update item.");
    const message = err instanceof Error ? err.message.toLowerCase() : "";
    if (message.includes("invalid request") || message.includes("characters or less")) {
      showInputLimitToast();
    }
  } finally {
    isSaving.value = false;
  }
};

const removeItem = async (item: ItemRecord) => {
  const confirmed = await confirmation.value?.ask("Archive", `Archive item "${item.name}"? You can restore it later.`);
  if (!confirmed) return;
  error.value = "";
  success.value = "";
  isSaving.value = true;
  try {
    await deleteItem(item.id);
    items.value = items.value.filter((row) => row.id !== item.id);
    archivedItem.value = [item, ...archivedItem.value];
    success.value = "Item archived.";
    showToastWithAction("Item archived", `${item.name} was archived.`, "Undo", async () => {
      await handleRestore(item);
    });
    if (selectedItem.value?.id === item.id) {
      closeDetails();
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Unable to archive item. Please try again.";
  } finally {
    isSaving.value = false;
  }
};

const saveModalEdit = async () => {
  if (!selectedItem.value) return;
  await saveEdit(selectedItem.value.id);
};

const handleRestore = async (item: ItemRecord) => {
  error.value = "";
  success.value = "";
  isSaving.value = true;
  try {
    const restored = await restoreItem(item.id);
    archivedItem.value = archivedItem.value.filter((row) => row.id !== item.id);
    items.value = [restored, ...items.value];
    success.value = "Item restored.";
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Unable to restore item.";
  } finally {
    isSaving.value = false;
  }
};

const handleScannerScan = (event: ScannerScanEvent) => {
  if (scannerMode.value === "admin_item_edit") {
    editBarcode.value = event.value;
    return;
  }
  barcode.value = event.value;
};

onMounted(() => {
  const previous = layoutConfig?.itemReturn.value;
  if (previous) {
    layoutConfig.itemReturn.value = undefined;
    searchQuery.value = previous.search;
    statusFilter.value = previous.status;
  }
  void loadItem().then(async () => {
    if (!previous || route.path !== managerPath("/items")) return;
    await nextTick();
    window.scrollTo(0, previous.scroll);
    const row = items.value.find(item => item.id === previous.id);
    if (row) openDetails(row);
  });
  if (isIndividualAccount.value) return;
  void listTenantAccounts().then((rows) => {
    tenantAccounts.value = rows
      .filter((account) => account.is_active)
      .map(({ id, auth_email }) => ({ id, auth_email }));
    tenantAccounts.value.sort((left, right) => left.auth_email.localeCompare(right.auth_email));
  }).catch(() => {
    tenantAccounts.value = [];
  });
});

onUnmounted(() => {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
});
if(route){
 useListTools(isLoadingArchived, bulkMode, creating)
 useRecordJump(isLoading,(id,_edit)=>{
  const row=items.value.find(r=>r.id===id)
  if(row){void openDetails(row);if(_edit)void startEdit(row)}
 },()=>{searchQuery.value="";statusFilter.value="all";bulkMode.value=false})
}
</script>

<style scoped>
.form-help-row {
  display: flex;
  justify-content: space-between;
  margin-top: 0.35rem;
  font-size: 0.75rem;
}

.loan-holder {
  display: block;
  width: 128px;
  overflow-wrap: anywhere;
}

.item-notes-cell {
  min-width: 220px;
}

.scoped-accounts-cell {
  display: inline-block;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

.scoped-accounts-field {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-notes-input {
  width: 100%;
}

.item-notes-readonly {
  min-height: 1.5rem;
  padding: 0.35rem 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(10, 14, 25, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  z-index: 1000;
}

.modal {
  width: min(900px, calc(100vw - 2rem));
  max-width: 100%;
  max-height: 90vh;
  overflow: auto;
  overflow-x: hidden;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  padding: 1.25rem;
}


.modal label {
  display: block;
  margin-bottom: 0.7rem;
}

.modal label input,
.modal label select,
.modal label textarea {
  width: 100%;
  box-sizing: border-box;
  margin-top: 0.35rem;
}

.modal .admin-actions {
  margin-top: 0.95rem;
  gap: 0.55rem;
  flex-wrap: wrap;
}


.field-plain {
  border-color: transparent;
  background: transparent;
  padding-left: 0;
}

.field-disabled {
  color: var(--muted);
  opacity: 0.65;
}

.bulk-action-bar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-bottom: 0.85rem;
  padding: 0.6rem 0.8rem;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
}

</style>
