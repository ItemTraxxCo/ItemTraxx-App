<template>
  <ExportDialog :count="filteredLogs.length" :loading="isLoading" :error="error || ''" @csv="exportCsv" @pdf="exportPdf" />
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="page-nav-left">
        <RouterLink class="button-link" :to="managerRoot">Back</RouterLink>
      </div>
      <div class="spread">
        <h1>Item logs</h1>
        <div class="admin-toolbar-actions">
          <button v-if="error" type="button" :disabled="isLoading" @click="loadLogs">Retry</button>
          <button type="button" :disabled="isLoading || Boolean(error)" @click="exportCsv">Export CSV</button>
          <button type="button" :disabled="isLoading || Boolean(error)" @click="exportPdf">Export PDF</button>
        </div>
      </div>
      <button v-if="route.query.origin==='home'" class="quiet" @click="router.back()">× Back to Overview</button>
      <RouterLink v-if="route.query.item||route.query.borrower" :to="route.path">Show all transactions</RouterLink>
      <Transaction v-if="activeLog" :log="activeLog" @close="activeLog=null"/>
      <p class="admin-hero-copy">Filter checkout and return activity, then export the current view to PDF and CSV.</p>
    </div>

    <div class="card admin-section-card activity-list">
      <div class="form-grid-2 directory-filters activity-filters">
        <label>
          <TextField v-model="searchQuery" label="Search logs" placeholder="Search item, barcode or borrower" />
        </label>
        <label>
          <select aria-label="Action" v-model="actionFilter">
            <option value="all">All actions</option>
            <option
              v-for="option in ITEM_LOG_ACTION_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
        <label>
          From
          <input v-model="dateFrom" type="date" />
        </label>
        <label>
          To
          <input v-model="dateTo" type="date" />
        </label>
      </div>
      <p class="visually-hidden" role="status">Showing {{ filteredLogs.length }} of {{ logs.length }} log entries.</p>
      <BoneyardSkeleton
        :column-widths="isIndividualAccount ? individualWidths : undefined"
        :table-headers="logFixtureHeaders" animate="solid" color="#e7e7e4" dark-color="#343434"
        name="admin-item-logs-table"
        :loading="isLoading"
        variant="table"
        :rows="7"
        :columns="logFixtureHeaders.length"
        label="Loading item logs"
      >
        <template #fixture>
          <BoneyardTableFixture :headers="logFixtureHeaders" :rows="7" />
        </template>

        <div v-if="!isLoading" class="table-wrap">
          <table class="table" :class="{'log-columns': isIndividualAccount}">
            <colgroup v-if="isIndividualAccount">
              <col v-for="(width, index) in individualWidths" :key="index" :style="{'--column-width': width + '%'}" />
            </colgroup>
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th v-if="!isIndividualAccount" class="tenant-account-column">Tenant Account</th>
                <th>Borrower</th>
                <th>Item</th>
                <th>Barcode</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="log in filteredLogs" :key="log.id" :data-record="log.id" tabindex="0" @click="activeLog=log" @keydown.enter="activeLog=log">
                <td :title="formatTime(log.action_time)">{{ activityTime(log.action_time) }}</td>
                <td>
                  <span class="log-action">
                    <Glyph v-if="log.action_type === 'checkout'" name="out" />
                    <Glyph v-else-if="log.action_type?.includes('return')" name="in" />
                    {{ log.action_type === "checkout" ? "Checked out" : log.action_type === "return" ? "Returned" : formatActionLabel(log.action_type) }}
                  </span>
                </td>
                <td v-if="!isIndividualAccount">
                  <span class="tenant-account-cell" data-session-replay-mask :title="log.tenant_account?.auth_email || 'Unknown account'">
                    {{ log.tenant_account?.auth_email || "Unknown account" }}
                  </span>
                </td>
                <td>
                  <span v-if="log.borrower" data-session-replay-mask>
                    {{ log.borrower.username }} ({{ log.borrower.borrower_id }})
                  </span>
                  <span v-else class="muted">-</span>
                </td>
                <td>{{ log.item?.name || "—" }}</td>
                <td class="muted">{{ log.item?.barcode || "—" }}</td>
              </tr>
              <tr v-if="!isLoading && !error && !filteredLogs.length">
                <td :colspan="logFixtureHeaders.length" class="muted">No logs match your search. If you believe this is an error, please contact support.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </BoneyardSkeleton>
      <p v-if="error" class="error" v-app-toast-error>{{ error }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
const individualWidths = [16, 17, 20, 25, 22];
import Glyph from "../../../components/manager/Glyph.vue";
import { activityTime } from "../../../components/manager/activityTime";
import TextField from "../../../components/manager/TextField.vue";
import ExportDialog from "../../../components/manager/ExportDialog.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useRecordJump } from "../../../components/manager/navigation";
const route = useRoute();
const router = useRouter();
import BoneyardSkeleton from "../../../components/BoneyardSkeleton.vue";
import BoneyardTableFixture from "../../../components/BoneyardTableFixture.vue";
import { fetchItemLogs, type ItemLog } from "../../../services/itemService";
import { exportRowsToCsv, exportRowsToPdf } from "../../../services/exportService";
import { useManagerContext } from "../../../composables/useManagerContext";
import { formatActionLabel, ITEM_LOG_ACTION_OPTIONS } from "../../../utils/actionLabel";
import { getAuthState } from "../../../store/authState";

const { managerRoot, isIndividualAccount } = useManagerContext();

import Transaction from "../../../components/manager/Transaction.vue";
const activeLog=ref<ItemLog|null>(null)
const logs = ref<ItemLog[]>([]);
const isLoading = ref(true);
const error = ref("");
const searchQuery = ref("");
const actionFilter = ref("all");
const dateFrom = ref("");
const dateTo = ref("");
const auth = getAuthState();
let requestVersion = 0;
const logFixtureHeaders = computed(() => ["Time", "Action", ...(isIndividualAccount?.value ? [] : ["Tenant Account"]), "Borrower", "Item", "Barcode"]);
const isBoneyardCapture =
  import.meta.env.VITE_E2E_TEST_UTILS === "true" &&
  new URLSearchParams(window.location.search).has("boneyard");

const filteredLogs = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  return logs.value.filter((log) => {
    if (actionFilter.value !== "all" && log.action_type !== actionFilter.value) {
      return false;
    }

    const timestamp = Date.parse(log.action_time);
    if (dateFrom.value) {
      const fromTs = Date.parse(`${dateFrom.value}T00:00:00`);
      if (!Number.isNaN(timestamp) && !Number.isNaN(fromTs) && timestamp < fromTs) {
        return false;
      }
    }
    if (dateTo.value) {
      const toTs = Date.parse(`${dateTo.value}T00:00:00`);
      if (!Number.isNaN(timestamp) && !Number.isNaN(toTs)) {
        const endExclusive = new Date(toTs);
        endExclusive.setDate(endExclusive.getDate() + 1);
        if (timestamp >= endExclusive.getTime()) return false;
      }
    }

    const rawAction = (log.action_type || "").toLowerCase();
    const actionLabel = formatActionLabel(log.action_type).toLowerCase();
    const borrower = log.borrower
      ? `${log.borrower.username} ${log.borrower.borrower_id}`.toLowerCase()
      : "";
    const item = log.item ? `${log.item.name} ${log.item.barcode}`.toLowerCase() : "";
    const tenantAccount = log.tenant_account?.auth_email?.toLowerCase() ?? "";
    return !query || rawAction.includes(query) || actionLabel.includes(query) || borrower.includes(query) || item.includes(query) || tenantAccount.includes(query);
  });
});

const loadLogs = async () => {
  const version = ++requestVersion;
  isLoading.value = true;
  error.value = "";
  try {
    const param=(k:string)=>typeof route.query[k]==="string"&&/^[a-zA-Z0-9_-]+$/.test(String(route.query[k]))?String(route.query[k]):undefined
    const result = await fetchItemLogs({item:param("item"),borrower:param("borrower")});
    const id=param("focus")
    if(id&&!result.some(row=>row.id===id))result.push(...await fetchItemLogs({id}))
    if(!id&&(param("item")||param("borrower"))&&result.length) void router.replace({path:route.path,query:{...route.query,focus:result[0]!.id}})
    if (version === requestVersion) logs.value = result;
  } catch (err) {
    if (version === requestVersion) error.value = err instanceof Error ? err.message : "Unable to load logs. Please sign out completely and sign back in.";
  } finally {
    if (version === requestVersion) isLoading.value = false;
  }
};

const exportRows = computed(() =>
  filteredLogs.value.map((log) => ({
    action_time: formatTime(log.action_time),
    action_type: formatActionLabel(log.action_type),
    tenant_account: log.tenant_account?.auth_email ?? "",
    borrower: log.borrower
      ? `${log.borrower.username} (${log.borrower.borrower_id})`
      : "",
    item: log.item ? `${log.item.name} (${log.item.barcode})` : "",
  }))
);

const exportCsv = () => {
  exportRowsToCsv(
    `item-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    ["action_time", "action_type", "tenant_account", "borrower", "item"],
    exportRows.value
  );
};

const exportPdf = async () => {
  await exportRowsToPdf(
    `item-logs-${new Date().toISOString().slice(0, 10)}.pdf`,
    "Item Logs Export",
    ["action_time", "action_type", "tenant_account", "borrower", "item"],
    exportRows.value
  );
};

const formatTime = (value: string) => {
  const date = new Date(value);
  return date.toLocaleString();
};

onMounted(() => {
  if (isBoneyardCapture) return;
  void loadLogs();
});
watch(() => [auth.userId, auth.workspaceContextId, auth.isAuthenticated], () => {
  requestVersion++;
  logs.value = [];
  searchQuery.value = '';
  error.value = '';
  if (auth.isAuthenticated && auth.workspaceContextId && !isBoneyardCapture) void loadLogs();
  else isLoading.value = false;
});
onUnmounted(() => { requestVersion++; logs.value = []; searchQuery.value = ''; });
watch(()=>[route.query.item,route.query.borrower].join(":"),()=>void loadLogs())
useRecordJump(isLoading,()=>{},()=>{searchQuery.value=dateFrom.value=dateTo.value="";actionFilter.value="all"})
</script>

<style scoped>
.tenant-account-column { width: 13rem; }
.tenant-account-cell {
  display: inline-block;
  max-width: min(24vw, 13rem);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  white-space: nowrap;
}
</style>
