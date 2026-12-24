<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Customers</h1>
        <p class="sa-toolbar-sub">Leads moved to customers and invoice/payment tracking.</p>
      </div>
    </div>

    <section class="sa-panel sa-filters compact-filters">
      <label
        >Search <input v-model.trim="search" type="text" placeholder="Search customers"
      /></label>
      <select aria-label="Invoice status" v-model="invoiceFilter">
        <option value="all">All statuses</option>
        <option value="paid_on_time">Paid, on time</option>
        <option value="paid_late">Paid, late</option>
        <option value="awaiting_payment">Awaiting payment</option>
        <option value="canceling">Canceling</option>
        <option value="none">No status entries</option>
      </select>
      <button class="sa-btn" type="button" :disabled="isLoading" @click="loadCustomers">Search</button>
    </section>

    <p v-if="error" class="sa-error" v-app-toast-error>{{ error }}</p>
    <div v-else class="sa-table-wrap">
      <table class="sa-table">
        <colgroup><col v-for="(width, index) in [44, 30, 26]" :key="index" :style="{ width: width + '%' }" /></colgroup>
        <thead>
          <tr>
            <th>Organization</th>
            <th>Plan</th>
            <th>Status</th>
          </tr>
        </thead>
        <TableLoading v-if="isLoading" :columns="3" />
        <tbody v-else>
          <tr
            v-for="customer in filteredCustomers"
            :key="customer.id"
            tabindex="0"
            aria-haspopup="dialog"
            @click="openCustomer(customer.id)"
            @keydown.enter.self.prevent="openCustomer(customer.id)"
            @keydown.space.self.prevent="openCustomer(customer.id)"
          >
            <td>
              <span data-session-replay-mask>{{ customer.organization }}</span>
            </td>
            <td>{{ planLabel(customer.plan) }}</td>
            <td>{{ statusLabel(customer.latest_status) }}</td>
          </tr>
          <tr v-if="!filteredCustomers.length">
            <td colspan="3" class="muted">No customers found.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="success" class="sa-notice" v-app-toast-message>{{ success }}</p>

    <PlatformDialog wide v-if="selectedCustomer" @close="closeCustomer" title="Customer Details">
      <div class="modal-body">
        <div class="kv-row">
          <span>Plan</span><strong>{{ planLabel(selectedCustomer.plan) }}</strong>
        </div>
        <div class="kv-row">
          <span>Schools</span><strong>{{ selectedCustomer.schools_count ?? "-" }}</strong>
        </div>
        <div class="kv-row">
          <span>Name</span><strong data-session-replay-mask>{{ selectedCustomer.name }}</strong>
        </div>
        <div class="kv-row">
          <span>Organization</span><strong data-session-replay-mask>{{ selectedCustomer.organization }}</strong>
        </div>
        <div class="kv-row">
          <span>Reply Email</span><strong data-session-replay-mask>{{ selectedCustomer.reply_email }}</strong>
        </div>
        <div class="kv-row">
          <span>Stage</span><strong>{{ stageLabel(selectedCustomer.stage) }}</strong>
        </div>
        <div class="kv-row">
          <span>Details</span>
          <p data-session-replay-mask>{{ selectedCustomer.details || "-" }}</p>
        </div>
        <div class="kv-row">
          <span>Status</span><strong>{{ statusLabel(selectedCustomer.latest_status) }}</strong>
        </div>
      </div>

      <section class="sa-panel">
        <h2>Add Invoice Status Entry</h2>
        <div class="sa-filters">
          <label
            >Invoice ID <input v-model.trim="invoiceIdDraft" type="text" placeholder="Enter invoice ID"
          /></label>
          <label
            >Status
            <select v-model="invoiceStatusDraft">
              <option value="paid_on_time">Paid, on time</option>
              <option value="paid_late">Paid, late</option>
              <option value="awaiting_payment">Awaiting payment</option>
              <option value="canceling">Canceling</option>
            </select>
          </label>
          <button class="sa-btn primary" type="button" :disabled="isSaving" @click="addStatusEntry">
            Add Entry
          </button>
        </div>
      </section>

      <section class="sa-panel">
        <h2>Status History</h2>
        <div class="sa-table-wrap">
          <table class="sa-table">
            <thead>
              <tr>
                <th>Created</th>
                <th>Invoice ID</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in selectedCustomer.status_logs" :key="entry.id">
                <td>{{ formatDate(entry.created_at) }}</td>
                <td>{{ entry.invoice_id }}</td>
                <td>{{ statusLabel(entry.status) }}</td>
              </tr>
              <tr v-if="!selectedCustomer.status_logs.length">
                <td colspan="3" class="muted">No status entries yet.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div class="panel-actions">
        <button class="sa-btn" type="button" @click="closeCustomer">Close</button>
      </div>
    </PlatformDialog>
  </main>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { computed, onMounted, ref } from "vue";

import { toUserFacingErrorMessage } from "../../services/appErrors";
import {
  addCustomerStatusEntry,
  listCustomers,
  type CustomerInvoiceStatus,
  type CustomerRecord,
} from "../../services/superOps/salesCustomers";

const customers = ref<CustomerRecord[]>([]);
const invoiceFilter = ref("all");
const filteredCustomers = computed(() =>
  customers.value.filter(
    (row) => invoiceFilter.value === "all" || (row.latest_status || "none") === invoiceFilter.value,
  ),
);
const search = ref("");
const isLoading = ref(false);
const isSaving = ref(false);
const error = ref("");
const success = ref("");
const selectedCustomerId = ref("");
const invoiceIdDraft = ref("");
const invoiceStatusDraft = ref<CustomerInvoiceStatus>("awaiting_payment");

const selectedCustomer = computed(
  () => customers.value.find((row) => row.id === selectedCustomerId.value) ?? null,
);

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
};

const planLabel = (value: CustomerRecord["plan"]) =>
  value === "enterprise" ? "Enterprise" : value === "growth" ? "Growth" : "Core";

const stageLabel = (value: CustomerRecord["stage"]) =>
  value === "quote_converted_to_invoice" ? "Quote converted to invoice" : value.split("_").join(" ");

const statusLabel = (value: CustomerInvoiceStatus | null) => {
  if (!value) return "No status entries";
  if (value === "paid_on_time") return "Paid, on time";
  if (value === "paid_late") return "Paid, late";
  if (value === "awaiting_payment") return "Awaiting payment";
  return "Canceling";
};

const loadCustomers = async () => {
  isLoading.value = true;
  error.value = "";
  success.value = "";
  try {
    const response = await listCustomers({ search: search.value, limit: 200 });
    customers.value = response.customers ?? [];
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to load customers.");
  } finally {
    isLoading.value = false;
  }
};

const openCustomer = (id: string) => {
  selectedCustomerId.value = id;
  invoiceIdDraft.value = "";
  invoiceStatusDraft.value = "awaiting_payment";
};

const closeCustomer = () => {
  selectedCustomerId.value = "";
};

const addStatusEntry = async () => {
  if (!selectedCustomer.value) return;
  if (!invoiceIdDraft.value) {
    error.value = "Invoice ID is required.";
    return;
  }
  isSaving.value = true;
  error.value = "";
  success.value = "";
  try {
    const response = await addCustomerStatusEntry({
      lead_id: selectedCustomer.value.id,
      invoice_id: invoiceIdDraft.value,
      status: invoiceStatusDraft.value,
    });
    const entry = response.entry;
    customers.value = customers.value.map((row) =>
      row.id === selectedCustomer.value?.id
        ? {
            ...row,
            latest_status: entry.status,
            latest_invoice_id: entry.invoice_id,
            status_logs: [entry, ...row.status_logs],
          }
        : row,
    );
    success.value = "Status entry added.";
    invoiceIdDraft.value = "";
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to add status entry.");
  } finally {
    isSaving.value = false;
  }
};

onMounted(() => {
  void loadCustomers();
});
</script>

<style scoped>
.page {
  max-width: 1320px;
  margin: 0 auto;
  padding: 2rem;
}

.page-nav-left {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-bottom: 1.25rem;
}

.panel-actions {
  display: flex;
  gap: 0.5rem;
  margin-top: 1rem;
}

.modal-body {
  display: grid;
  gap: 0.5rem;
  margin-bottom: 1.25rem;
}

.kv-row {
  display: grid;
  grid-template-columns: minmax(140px, 180px) minmax(0, 1fr);
  gap: 0.65rem;
}

.kv-row span {
  color: var(--muted);
  font-weight: 600;
}

.kv-row strong,
.kv-row p {
  margin: 0;
  word-break: break-word;
}

@media (max-width: 980px) {
  .kv-row {
    grid-template-columns: 1fr;
  }
}
</style>
