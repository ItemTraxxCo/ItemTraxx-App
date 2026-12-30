<template>
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="page-nav-left">
        <RouterLink class="button-link" :to="managerRoot">Back</RouterLink>
      </div>

      <div class="spread">
        <h1>Bulk item import</h1>
        <button v-if="featureEnabled" @click="downloadTemplate">Download template CSV</button>
      </div>
      <p v-if="!featureEnabled" class="error">Bulk item import is disabled.</p>
      <p v-else class="admin-hero-copy">Paste CSV rows, preview parsed entries, then import items in one click.</p>
    </div>

    <div v-if="featureEnabled" class="tool-split" :aria-busy="checkingFeature" :inert="checkingFeature">
    <div class="card admin-section-card">
      <div class="admin-section-header">
        <div>
          <h2>1. Paste or choose CSV</h2>
          <p class="muted">Import up to {{ limitLabel }} items at a time. Name and barcode are required. Serial number and notes are optional. Include a header to reorder columns or add status.</p>
        </div>
      </div>
      <label>
        <span class="visually-hidden">Import CSV file</span>
        <input class="ph-no-capture" type="file" accept=".csv,text/csv" :disabled="isImporting || isReading" @change="handleCsvFileSelect" />
      </label>
      <label for="csv-rows">CSV rows</label>
      <textarea
        v-model="rawInput"
        :disabled="isImporting || isReading"
        id="csv-rows" aria-label="CSV rows" data-session-replay-mask rows="7"
        placeholder="name,barcode,serial_number,notes&#10;Camera A,ITX-001,SN1001,Main checkout camera"
        @input="invalidatePreview"
      ></textarea>
      <div class="form-actions">
        <button type="button" :disabled="isImporting || isReading" @click="parseRows">
          {{ isReading ? "Reading CSV..." : "Parse rows" }}
        </button>
      </div>
    </div>

    <div class="card admin-section-card">
      <h2>2. Import preview</h2>
      <p v-if="overLimit" class="error" role="alert">
        {{ parsedRows.length.toLocaleString("en-US") }} items exceed the {{ limitLabel }}-item limit.
        Split the CSV into smaller batches and parse again.
      </p>
      <p v-else class="muted" role="status">{{ parsedRows.length }} ready · {{ parseSkipped.length }} skipped</p>
      <p v-if="preview?.hasAccounts" class="muted">Account access is not imported. Review access for these items after import.</p>
      <p v-if="preview?.hasOtherColumns" class="muted">Extra columns are ignored. Only name, barcode, serial_number, status and notes are imported.</p>
      <p v-if="parsedRows.some(item => item.status === 'checked_out')" class="muted">A checked-out status does not restore the borrower or checkout history.</p>
      <template v-if="parsedRows.length">
      <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Barcode</th>
            <th>Serial</th>
            <th v-if="preview?.hasStatus">Status</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in parsedRows.slice(0, 200)" :key="`${row.barcode}-${index}`">
            <td>{{ row.name }}</td>
            <td>{{ row.barcode }}</td>
            <td>{{ row.serial_number || "-" }}</td>
            <td v-if="preview?.hasStatus">{{ formatItemStatus(row.status ?? "available") }}</td>
            <td data-session-replay-mask>{{ row.notes || "-" }}</td>
          </tr>
        </tbody>
      </table>
      </div>
      <p v-if="parsedRows.length > 200" class="muted">Showing first 200 rows in preview.</p>
      <div class="form-actions">
        <button type="button" class="button-primary" :disabled="isImporting || overLimit" @click="runImport">
          {{ isImporting ? "Importing..." : "Step 3: Import rows" }}
        </button>
      </div>
      </template>
    </div>
    </div>

    <div class="card admin-section-card" v-if="featureEnabled && parseSkipped.length">
      <div class="admin-section-header">
        <div>
          <h2>Skipped during preview ({{ parseSkipped.length }})</h2>
          <p class="admin-section-copy">The preview keeps the first valid row for each barcode and ignores differences in capitalization.</p>
        </div>
      </div>
      <ul>
        <li v-for="(item, index) in parseSkipped" :key="`parse-${index}`">
          Row {{ item.row }} · {{ item.barcode }} — {{ item.reason }}
        </li>
      </ul>
      <div class="form-actions">
        <button type="button" @click="downloadValidationReport('parse')">
          Download Parse Validation Report
        </button>
      </div>
    </div>

    <div class="card admin-section-card" v-if="featureEnabled && importResult">
      <div class="admin-section-header">
        <div>
          <h2>Import Result</h2>
          <p class="admin-section-copy">Review inserted rows and any rows skipped during import.</p>
        </div>
      </div>
      <p>
        Inserted: <strong>{{ importResult.inserted }}</strong>
        | Skipped: <strong>{{ importResult.skipped }}</strong>
      </p>
      <div v-if="importResult.skipped_rows.length">
        <h3>Skipped Rows</h3>
        <ul>
          <li v-for="(item, index) in importResult.skipped_rows" :key="`skip-${index}`">
            <template v-if="item.row">Row {{ item.row }} · </template>{{ item.barcode }} — {{ item.reason }}
          </li>
        </ul>
        <div class="form-actions">
          <button type="button" @click="downloadValidationReport('import')">
            Download Import Validation Report
          </button>
        </div>
      </div>
    </div>

    <p v-if="error" class="error" v-app-toast-error>{{ error }}</p>
    <p v-if="success" class="success" v-app-toast-message="{ kind: success.startsWith('CSV loaded.') ? 'info' : 'success' }">{{ success }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { RouterLink } from "vue-router";
import { parseItemCsv, type ImportIssue } from "../../../utils/itemImport";
import { formatItemStatus } from "../../../utils/itemStatus";
import itemImportTemplate from "../../../assets/item-import-template.csv?raw";
import { bulkImportItem, fetchWorkspaceSettings } from "../../../services/adminOpsService";
import { toUserFacingErrorMessage } from "../../../services/appErrors";
import { capturePostHogEvent } from "../../../services/posthogService";
import { exportRowsToCsv } from "../../../services/exportService";
import { useManagerContext } from "../../../composables/useManagerContext";

const { managerRoot } = useManagerContext();

const rawInput = ref("");
const preview = shallowRef<ReturnType<typeof parseItemCsv>>();
const parsedRows = computed(() => preview.value?.items ?? []);
const importLimit = 1_000;
const limitLabel = importLimit.toLocaleString("en-US");
const overLimit = computed(() => parsedRows.value.length > importLimit);
const parseSkipped = computed(() => preview.value?.issues ?? []);
const isImporting = ref(false);
const isReading = ref(false);
const error = ref("");
const success = ref("");
const featureEnabled = ref(true);
const checkingFeature = ref(true);
const importResult = ref<{
  inserted: number;
  skipped: number;
  skipped_rows: ImportIssue[];
} | null>(null);

const invalidatePreview = () => {
  preview.value = undefined;
  importResult.value = null;
  error.value = "";
  success.value = "";
};

const downloadTextFile = (filename: string, content: string, contentType: string) => {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

const downloadTemplate = () => {
  downloadTextFile("item-import-template.csv", itemImportTemplate, "text/csv;charset=utf-8");
};

const downloadValidationReport = (source: "parse" | "import") => {
  const rows =
    source === "parse"
      ? parseSkipped.value
      : (importResult.value?.skipped_rows ?? []);
  if (!rows.length) {
    error.value = "No validation rows to export.";
    return;
  }
  const filename =
    source === "parse"
      ? `item-import-parse-validation-${new Date().toISOString().slice(0, 10)}.csv`
      : `item-import-validation-${new Date().toISOString().slice(0, 10)}.csv`;
  exportRowsToCsv(filename, ["row", "barcode", "reason"], rows);
};

const parseRows = () => {
  invalidatePreview();
  preview.value = parseItemCsv(rawInput.value);
  error.value = preview.value.error;
};

const runImport = async () => {
  if (isImporting.value || overLimit.value) return;
  const current = preview.value;
  if (!current?.items.length) {
    error.value = "Parse rows first.";
    return;
  }

  isImporting.value = true;
  error.value = "";
  success.value = "";
  importResult.value = null;

  try {
    const result = await bulkImportItem(current.items);
    importResult.value = {
      inserted: result.inserted,
      skipped: result.skipped,
      skipped_rows: result.skipped_rows.map(issue => ({
        ...issue, row: current.sourceRows.get(issue.barcode.toLowerCase()),
      })),
    };

    capturePostHogEvent("item_bulk_import_completed", {
      inserted: result.inserted,
      skipped: result.skipped,
    });
    success.value = `Import complete. Added ${result.inserted} items.`;
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to import rows.");
  } finally {
    isImporting.value = false;
  }
};

const handleCsvFileSelect = async (event: Event) => {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file) {
    return;
  }
  isReading.value = true;
  invalidatePreview();
  rawInput.value = "";
  try {
    rawInput.value = await file.text();
    success.value = "CSV loaded. Click \"Parse rows\" to preview.";
  } catch {
    error.value = "Unable to read CSV file.";
  } finally {
    isReading.value = false;
    if (input) {
      input.value = "";
    }
  }
};

onMounted(async () => {
  try {
    const settings = await fetchWorkspaceSettings();
    featureEnabled.value = settings.feature_flags.enable_bulk_item_import;
  } catch {
    featureEnabled.value = true;
  } finally {
    checkingFeature.value = false;
  }
});
</script>
