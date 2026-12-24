<template>
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="page-nav-left">
        <RouterLink class="button-link" :to="managerRoot">Back</RouterLink>
      </div>

      <h1>Barcode generator</h1>
      <p v-if="!featureEnabled" class="error">Barcode generator is disabled for this tenant.</p>
      <p v-else class="admin-hero-copy">Enter one barcode per line, add a message, then generate and download.</p>
    </div>

    <div v-if="featureEnabled" class="tool-split" :aria-busy="checkingFeature" :inert="checkingFeature">
      <form class="form" novalidate @submit.prevent="generateBarcodes">
        <label>
          Barcodes · one per line
          <textarea v-model="barcodeInput" data-session-replay-mask rows="7"
            placeholder="EXAMPLE-001&#10;EXAMPLE-002&#10;EXAMPLE-003"
            @input="invalidateGeneratedBarcodes" />
        </label>
        <label>
          Label message
          <TextField v-model="messageInput" label="Label message" :maxlength="120" placeholder="Optional message"/>
        </label>
        <div class="form-actions">
          <button class="button-primary" :disabled="generating">{{ generating ? "Generating…" : "Generate labels" }}</button>
        </div>
        <p v-if="error" class="error" v-app-toast-error>{{ error }}</p>
      </form>
      <section class="label-preview" data-session-replay-mask>
        <div class="spread">
          <h2>Labels<span v-if="labels.length"> · {{ labels.length }}</span></h2>
          <button v-if="labels.length" @click="printLabels">Print</button>
          <button class="button-primary" :disabled="!labels.length" @click="downloadPdf">Download PDF</button>
        </div>
        <p v-if="!labels.length" class="muted">Generate labels to preview and download them.</p>
        <figure v-for="{ code, pattern } in labels" :key="code">
          <svg :viewBox="'-10 0 ' + (pattern.modules + 20) + ' 52'" preserveAspectRatio="none" aria-hidden="true">
            <rect v-for="bar in pattern.bars" :key="bar.start" :x="bar.start" :width="bar.width" height="52"/>
          </svg>
          <figcaption>{{ code }}<div>{{ messageInput }}</div></figcaption>
        </figure>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import { RouterLink } from "vue-router";
import TextField from "../../../components/manager/TextField.vue";
import { createBarcodePattern, downloadBarcodePdf, type BarcodePattern } from "../../../services/barcodePdfService";
import { fetchWorkspaceSettings } from "../../../services/adminOpsService";
import { toUserFacingErrorMessage } from "../../../services/appErrors";
import { useManagerContext } from "../../../composables/useManagerContext";

const { managerRoot } = useManagerContext();

const barcodeInput = ref("");
const messageInput = ref("");
const labels = shallowRef<{code: string; pattern: BarcodePattern}[]>([]);
const generating = ref(false);
const printLabels = () => window.print();
const error = ref("");
const featureEnabled = ref(true);
const checkingFeature = ref(true);

const normalizeBarcodes = (raw: string) => {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return Array.from(new Set(lines));
};

const invalidateGeneratedBarcodes = () => {
  labels.value = [];
  error.value = "";
};

const generateBarcodes = async () => {
  const parsed = normalizeBarcodes(barcodeInput.value);
  if (!parsed.length) {
    error.value = "Enter at least one barcode.";
    labels.value = [];
    return;
  }
  error.value = "";
  generating.value = true;
  const source = barcodeInput.value;
  try {
    const { default: encode } = await import("jsbarcode");
    if (source !== barcodeInput.value) return;
    labels.value = parsed.map(code => ({ code, pattern: createBarcodePattern(code, encode) }));
  } catch {
    labels.value = [];
    error.value = "Couldn’t generate labels. Check that each barcode is valid for CODE128.";
  } finally {
    generating.value = false;
  }
};

const downloadPdf = async () => {
  try {
    await downloadBarcodePdf(labels.value.map(label => label.code), messageInput.value);
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to generate PDF.");
  }
};

onMounted(async () => {
  try {
    const settings = await fetchWorkspaceSettings();
    featureEnabled.value = settings.feature_flags.enable_barcode_generator;
  } catch {
    featureEnabled.value = true;
  } finally {
    checkingFeature.value = false;
  }
});
</script>

<style scoped>
figure {
  background: white;
  color: black;
  border-radius: 8px;
  margin: 14px 0;
  padding: 16px;
  text-align: center;
  overflow-wrap: anywhere;
  break-inside: avoid;
}
svg { width: 100%; max-width: 300px; height: 52px; }
@media print {
  :global(body:has(.label-preview) .mgr-side),
  :global(body:has(.label-preview) .mgr-header),
  .admin-hero, form, .spread { display: none; }
  :global(body:has(.label-preview) .mgr-main) { margin: 0; }
  .tool-split { display: block; }
  .tool-split .label-preview { border: 0; padding: 0; }
}
</style>
