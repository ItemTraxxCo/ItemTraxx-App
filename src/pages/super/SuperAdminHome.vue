<template>
  <LoadingRows v-if="isLoading && review" split />
  <main v-else-if="error" class="page">
    <p role="alert">{{ error }}</p>
    <button @click="loadAll">Retry</button>
  </main>
  <main v-else-if="review" class="split" :class="{ reading }">
    <section>
      <div class="section-title">
        <h1>Review inbox</h1>
        <span class="micro">{{ queue.length }} open</span>
      </div>
      <div class="tabs">
        <button
          v-for="name in filters"
          :key="name"
          :class="{ on: filter === name }"
          @click="
            filter = name;
            selected = 0;
            reading = false;
          "
        >
          {{ name }}
        </button>
      </div>
      <p v-if="supportError" role="alert">{{ supportError }} <button @click="loadAll">Retry</button></p>
      <button
        v-for="(row, i) in queue"
        :key="row.key"
        class="line"
        :class="{ selected: i === selected }"
        @click="
          selected = i;
          reading = true;
        "
      >
        <i class="dot" :class="row.color" /><span class="text" data-session-replay-mask
          ><b>{{ row.name }}</b
          ><small>{{ row.sub }}</small></span
        ><span class="suffix">{{ row.kind }}</span>
      </button>
      <p v-if="!queue.length" class="blank">All caught up</p>
    </section>
    <section class="reader">
      <template v-if="current">
        <div class="row">
          <button class="mobileback quiet" @click="reading = false"><Glyph name="back" />Back</button>
          <span class="status"><i class="dot" :class="current.color" />{{ current.kind }}</span>
          <span class="push micro">{{ selected + 1 }} of {{ queue.length }}</span>
          <button class="quiet" aria-label="Previous" @click="move(-1)">↑ <kbd>K</kbd></button>
          <button class="quiet" aria-label="Next" @click="move(1)">↓ <kbd>J</kbd></button>
        </div>
        <article data-session-replay-mask>
          <h1>{{ current.name }}</h1>
          <p class="description muted">{{ current.sub }}</p>
          <dl>
            <div v-for="(value, label) in current.details" :key="label">
              <dt>{{ label }}</dt>
              <dd data-session-replay-mask>{{ value }}</dd>
            </div>
          </dl>
          <div class="actions">
            <button
              v-if="current.kind === 'Approval'"
              class="button-primary"
              @click="confirmApproval = current.id"
            >
              Approve
            </button>
            <button v-if="current.kind === 'Alert'" @click="router.push('/super-admin/control')">
              Control center
            </button>
            <button
              v-if="current.kind === 'Support'"
              @click="router.push({ name: 'super-admin-support-requests', query: { request: current.id } })"
            >
              Manage request
            </button>
          </div>
        </article>
      </template>
      <p v-else class="blank">No open requests</p>
    </section>
  </main>
  <main v-else class="page">
    <div v-if="!control">
      <div class="section-title">
        <h1>Platform overview</h1>
        <button class="plain" @click="router.push('/super-admin/control')">
          <i
            class="dot"
            :class="statusOverrideMode === 'auto' || statusOverrideMode === 'running' ? 'green' : 'gold'"
          />System · {{ statusOverrideMode }} <Glyph name="settings" />
        </button>
      </div>
      <div class="stats" style="--n: 6">
        <button
          v-for="stat in totals"
          :key="stat.label"
          class="stat"
          @click="router.push('/super-admin/' + stat.to)"
        >
          {{ stat.label }}<b><i v-if="isLoading" class="bone" style="width: 42px; height: 22px" /><template v-else>{{ stat.value }}</template></b>
        </button>
      </div>
      <section class="sep">
        <div class="section-title">
          <h2>Quick access</h2>
          <button
            class="quiet"
            @click="
              draft = [...chosen];
              editing = true;
            "
          >
            <Glyph name="settings" />Edit
          </button>
        </div>
        <div class="shortcuts">
          <button
            v-for="s in shortcuts.filter((s) => chosen.includes(s.key))"
            :key="s.key"
            @click="router.push(s.to)"
          >
            <Glyph :name="s.icon" />{{ s.label }}<Glyph name="right" />
          </button>
        </div>
      </section>
      <section class="sep cols">
        <div>
          <div class="section-title">
            <h2>Needs attention</h2>
            <button class="quiet" @click="router.push('/super-admin/review')">
              View inbox <Glyph name="right" />
            </button>
          </div>
          <template v-if="isLoading">
            <div v-for="i in 3" :key="i" class="line"><i class="bone" style="width: 48%" /></div>
          </template>
          <button
            v-for="row in isLoading ? [] : entries.slice(0, 5)"
            :key="row.key"
            class="line"
            @click="router.push({ name: 'super-admin-review', query: { entry: row.key } })"
          >
            <span class="mark" :class="row.color"
              ><Glyph :name="row.kind === 'Alert' ? 'status' : row.kind === 'Support' ? 'chat' : 'shield'" /></span
            ><span class="text" data-session-replay-mask
              ><b>{{ row.name }}</b
              ><small>{{ row.sub }}</small></span
            ><Glyph name="right" />
          </button>
          <button
            v-if="dashboard?.suspended_workspaces"
            class="line"
            @click="router.push('/super-admin/workspaces?status=suspended')"
          >
            <span class="mark gold"><Glyph name="team" /></span
            ><span class="text"
              ><b
                >{{ dashboard.suspended_workspaces }} suspended
                {{ dashboard.suspended_workspaces === 1 ? "workspace" : "workspaces" }}</b
              ><small>Review workspace access</small></span
            ><Glyph name="right" />
          </button>
          <button v-if="failedJobs" class="line" @click="jobs?.scrollIntoView()">
            <span class="mark red"><Glyph name="status" /></span>{{ failedJobs }} failed
            {{ failedJobs === 1 ? "job" : "jobs" }}
          </button>
          <p v-if="supportError" class="muted">{{ supportError }}</p>
          <p v-else-if="!isLoading && !entries.length && !dashboard?.suspended_workspaces && !failedJobs">All caught up</p>
        </div>
        <div>
          <div class="section-title">
            <h2>Recent privileged actions</h2>
            <button class="quiet" @click="auditOpen = true">View all <Glyph name="right" /></button>
          </div>
          <template v-if="isLoading">
            <div v-for="i in 3" :key="i" class="line"><i class="bone" style="width: 48%" /></div>
          </template>
          <button
            v-for="row in dashboard?.recent_actions?.slice(0, 5)"
            :key="row.id"
            class="line"
            @click="
              detail = {
                title: formatActionLabel(row.action_type),
                fields: {
                  Actor: row.actor_email || row.actor_id,
                  'Actor ID': row.actor_id,
                  Target: row.target_type,
                  'Target ID': row.target_id,
                  Time: formatDateTime(row.created_at),
                },
              }
            "
          >
            <span class="mark"><Glyph name="shield" /></span
            ><span class="text"
              ><b>{{ formatActionLabel(row.action_type) }}</b
              ><small data-session-replay-mask>{{ row.actor_email || row.actor_id }}</small></span
            ><span class="suffix">{{ new Date(row.created_at).toLocaleDateString() }}</span>
          </button>
          <p v-if="!isLoading && !dashboard?.recent_actions?.length" class="muted">No recent actions.</p>
        </div>
      </section>
      <section class="sep">
        <div class="section-title">
          <h2>Workspace activity</h2>
          <button class="quiet" @click="router.push('/super-admin/workspaces')">
            Workspaces <Glyph name="right" />
          </button>
        </div>
        <div class="table">
          <table class="num">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Items</th>
                <th>Borrowers</th>
                <th>Checked out</th>
                <th>Overdue</th>
                <th>Transactions · 7d</th>
              </tr>
            </thead>
            <TableLoading v-if="isLoading" :columns="6" :rows="4" />
            <tbody v-else>
              <tr v-for="w in dashboard?.workspace_metrics" :key="w.workspace_id">
                <td>
                  <RouterLink :to="{ name: 'super-admin-workspaces', query: { workspace: w.workspace_id } }">{{
                    w.workspace_name
                  }}</RouterLink>
                </td>
                <td>{{ w.item_total }}</td>
                <td>{{ w.borrowers_total }}</td>
                <td>{{ w.active_checkouts }}</td>
                <td>{{ w.overdue_items }}</td>
                <td>{{ w.transactions_7d }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!isLoading && !dashboard?.workspace_metrics?.length" class="muted">No workspace metrics available.</p>
      </section>
    </div>
    <section v-else :inert="isLoading">
      <div class="sa-toolbar"><h1>Control center</h1></div>
      <section class="sep">
        <h2>System status override</h2>
        <p>Auto follows platform health checks.</p>
        <div class="actions">
          <select aria-label="Status mode" v-model="statusOverrideMode">
            <option v-for="mode in ['auto', 'running', 'degraded', 'outage']" :key="mode">
              {{ mode }}
            </option></select
          ><button class="button-primary" :disabled="isSaving" @click="confirmMode = true">Save mode</button>
        </div>
      </section>
      <section class="sep">
        <div class="section-title">
          <h2>Alert rules</h2>
          <button @click="editRule()"><Glyph name="plus" />New rule</button>
        </div>
        <div class="table">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Metric</th>
                <th>Threshold</th>
                <th>Status</th>
              </tr>
            </thead>
            <TableLoading v-if="isLoading" :columns="4" :rows="4" />
            <tbody v-else>
              <tr
                v-for="r in controlCenter?.alert_rules"
                :key="r.id"
                tabindex="0"
                data-do="rule"
                @click="editRule(r)"
                @keydown.enter.self.prevent="editRule(r)"
              >
                <td>{{ r.name }}</td>
                <td>{{ formatActionLabel(r.metric_key) }}</td>
                <td>{{ r.threshold }}</td>
                <td>{{ r.is_enabled ? "Enabled" : "Disabled" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <button class="danger" @click="forceOpen = true">Force tenant re-login</button>
      <section class="report-card">
        <div class="report-card-header">
          <div>
            <h2>Active Alert Events</h2>
            <p class="muted">Live signals from the platform rules you have configured.</p>
          </div>
        </div>
        <p v-if="error" class="error" v-app-toast-error="{ suppressMessage: toastMessage }">{{ error }}</p>
        <table v-else class="table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Metric</th>
              <th>Current</th>
              <th>Threshold</th>
              <th>Severity</th>
            </tr>
          </thead>
          <TableLoading v-if="isLoading" :columns="5" :rows="4" />
          <tbody v-else>
            <tr v-for="item in dashboard?.alert_events ?? []" :key="item.id">
              <td>{{ item.name }}</td>
              <td>{{ item.metric_key }}</td>
              <td>{{ item.current }}</td>
              <td>{{ item.threshold }}</td>
              <td>
                <span class="severity" :class="`severity-${item.severity}`">{{ item.severity }}</span>
              </td>
            </tr>
            <tr v-if="(dashboard?.alert_events?.length ?? 0) === 0">
              <td colspan="5" class="muted">No active alerts.</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="report-card">
        <div class="report-card-header">
          <div>
            <h2>Pending Approvals</h2>
            <p class="muted">High-sensitivity actions waiting for explicit approval.</p>
          </div>
        </div>
        <table class="table">
          <thead>
            <tr>
              <th>Created</th>
              <th>Action</th>
              <th>Status</th>
              <th>Requested By</th>
              <th>Actions</th>
            </tr>
          </thead>
          <TableLoading v-if="isLoading" :columns="5" :rows="4" />
          <tbody v-else>
            <tr v-for="item in controlCenter?.approvals ?? []" :key="item.id">
              <td>{{ formatDateTime(item.created_at) }}</td>
              <td>{{ formatActionLabel(item.action_type) }}</td>
              <td>{{ item.status }}</td>
              <td>{{ item.requested_by }}</td>
              <td>
                <button
                  v-if="item.status === 'pending'"
                  type="button"
                  :disabled="isSaving"
                  @click="confirmApproval = item.id"
                >
                  Approve
                </button>
              </td>
            </tr>
            <tr v-if="!isLoading && !error && (controlCenter?.approvals?.length ?? 0) === 0">
              <td colspan="5" class="muted">No approval requests.</td>
            </tr>
          </tbody>
        </table>
      </section>
    </section>
    <section id="recent-jobs" ref="jobs" class="report-card report-card-wide">
      <div class="report-card-header">
        <div>
          <h2>Recent Jobs</h2>
          <p class="muted">Background jobs and automation activity from the platform queue.</p>
        </div>
      </div>
      <table class="table">
        <thead>
          <tr>
            <th>Updated</th>
            <th>Type</th>
            <th>Status</th>
            <th>Details</th>
          </tr>
        </thead>
        <TableLoading v-if="isLoading" :columns="4" :rows="4" />
        <tbody v-else>
          <tr
            v-for="item in controlCenter?.jobs ?? []"
            :key="item.id"
            tabindex="0"
            aria-haspopup="dialog"
            @click="openJob(item)"
            @keydown.enter.self.prevent="openJob(item)"
          >
            <td>{{ formatDateTime(item.updated_at) }}</td>
            <td>{{ item.job_type }}</td>
            <td>{{ item.status }}</td>
            <td class="mono">{{ summarizeDetails(item.details) }}</td>
          </tr>
          <tr v-if="!isLoading && !error && (controlCenter?.jobs?.length ?? 0) === 0">
            <td colspan="4" class="muted">No jobs yet.</td>
          </tr>
        </tbody>
      </table>
    </section>
    <PlatformDialog v-if="auditOpen" title="Privileged actions" wide @close="auditOpen = false">
      <table class="table">
        <thead>
          <tr>
            <th>When</th>
            <th>Action</th>
            <th>Actor</th>
            <th>Target</th>
          </tr>
        </thead>
        <TableLoading v-if="isLoading" :columns="4" :rows="4" />
        <tbody v-else>
          <tr v-for="item in dashboard?.recent_actions ?? []" :key="item.id">
            <td>{{ formatDateTime(item.created_at) }}</td>
            <td>{{ formatActionLabel(item.action_type) }}</td>
            <td>
              <span v-if="item.actor_email" data-session-replay-mask>{{ item.actor_email }}</span>
              <span v-else>{{ item.actor_id }}</span>
            </td>
            <td>{{ item.target_type || "-" }} {{ item.target_id || "" }}</td>
          </tr>
          <tr v-if="!isLoading && !error && (dashboard?.recent_actions?.length ?? 0) === 0">
            <td colspan="4" class="muted">No recent actions.</td>
          </tr>
        </tbody>
      </table>
    </PlatformDialog>
    <PlatformDialog v-if="editing" title="Edit quick access" @close="editing = false">
      <p class="muted">Select up to four shortcuts.</p>
      <div class="shortcut-options">
        <label v-for="s in shortcuts" :key="s.key"
          ><input
            type="checkbox"
            v-model="draft"
            :value="s.key"
            :disabled="draft.length >= 4 && !draft.includes(s.key)"
          />{{ s.label }}</label
        >
      </div>
      <template #actions
        ><button @click="editing = false">Cancel</button
        ><button :disabled="!draft.length" class="button-primary" @click="saveLinks">Save</button></template
      >
    </PlatformDialog>
    <PlatformDialog v-if="detail" :title="detail.title" @close="detail = null">
      <dl>
        <div v-for="(v, k) in detail.fields" :key="k">
          <dt>{{ k }}</dt>
          <dd>{{ v || "—" }}</dd>
        </div>
      </dl>
    </PlatformDialog>
    <PlatformDialog
      v-if="ruleOpen"
      :title="ruleId ? 'Edit alert rule' : 'New alert rule'"
      form
      @close="ruleOpen = false"
    >
      <div class="control-form-grid">
        <label>
          Name
          <input v-model="alertName" type="text" placeholder="Overdue checkouts high" />
        </label>
        <label>
          Metric
          <select v-model="alertMetricKey">
            <option value="suspended_workspaces">Suspended workspaces</option>
            <option value="overdue_items">Overdue items</option>
            <option value="active_checkouts">Active checkouts</option>
            <option value="transactions_7d">Transactions in 7 days</option>
          </select>
        </label>
        <div class="pair">
          <label>
            Threshold
            <input v-model.number="alertThreshold" type="number" min="1" step="1" />
          </label>
          <label>
            Status
            <select v-model="alertEnabled">
              <option :value="true">Enabled</option>
              <option :value="false">Disabled</option>
            </select>
          </label>
        </div>
      </div>
      <template #actions>
        <button @click="ruleOpen = false">Cancel <kbd>Esc</kbd></button>
        <button type="button" class="button-primary" :disabled="isSaving" @click="saveAlertRule">
          Save alert rule
        </button>
      </template></PlatformDialog
    >
    <PlatformDialog v-if="forceOpen" title="Force tenant re-login" form @close="forceOpen = false">
      <label>
        Tenant ID
        <input v-model="forceReauthWorkspaceId" type="text" placeholder="Tenant UUID" />
      </label>
      <div class="form-actions">
        <button type="button" :disabled="isSaving" @click="forceTenantSignOut">Force Tenant Re-Login</button>
      </div>
    </PlatformDialog>
    <PlatformDialog v-if="confirmMode" title="Save status mode?" @close="confirmMode = false">
      <p>{{ statusOverrideMode }}</p>
      <template #actions
        ><button @click="confirmMode = false">Cancel</button
        ><button
          class="button-primary"
          @click="
            confirmMode = false;
            saveStatusOverride();
          "
        >
          Save mode
        </button></template
      >
    </PlatformDialog>
  </main>
  <PlatformDialog v-if="confirmApproval" title="Approve request?" @close="confirmApproval = ''">
    <p>
      {{
        formatActionLabel(
          controlCenter?.approvals?.find((a) => a.id === confirmApproval)?.action_type ||
            dashboard?.pending_approvals?.find((a) => a.id === confirmApproval)?.action_type ||
            "",
        )
      }}
    </p>
    <template #actions
      ><button @click="confirmApproval = ''">Cancel</button
      ><button
        class="button-primary"
        :disabled="isSaving"
        @click="
          approve(confirmApproval);
          confirmApproval = '';
        "
      >
        Approve
      </button></template
    >
  </PlatformDialog>
  <p v-if="toastMessage" role="status" v-app-toast-message>{{ toastTitle }} · {{ toastMessage }}</p>
</template>
<script setup lang="ts">
import { computed, inject, type Ref, onMounted, onUnmounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { fetchSuperDashboard, type SuperDashboard } from "../../services/superAuditService";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import { formatActionLabel } from "../../utils/actionLabel";
import {
  approveRequest,
  forceWorkspaceReauth,
  getControlCenter,
  setRuntimeConfig,
  upsertAlertRule,
  type SuperControlCenter,
} from "../../services/superOps/controlCenter";

const dashboard = ref<SuperDashboard | null>(null);
const controlCenter = ref<SuperControlCenter | null>(null);
const isLoading = ref(true);
const isSaving = ref(false);
const error = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const statusOverrideMode = ref("auto");
const alertName = ref("");
const alertMetricKey = ref("overdue_items");
const alertThreshold = ref(5);
const alertEnabled = ref(true);
const forceReauthWorkspaceId = ref("");
let toastTimer: number | null = null;

const showToast = (title: string, message: string) => {
  toastTitle.value = title;
  toastMessage.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastTimer = null;
  }, 4000);
};

import { useRoute, useRouter } from "vue-router";
import Glyph from "../../components/manager/Glyph.vue";
import TableLoading from "../../components/superadmin/TableLoading.vue";
import LoadingRows from "../../components/superadmin/LoadingRows.vue";
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { shortcuts } from "../../components/superadmin/navigation";
import { listSupportRequests, type SupportRequestListItem } from "../../services/superOps/support";
import type { SuperAlertRule } from "../../services/superOps/controlCenter";
import { getAuthState } from "../../store/authState";
const route = useRoute(),
  router = useRouter();
const inboxCount = inject<Ref<number | undefined>>("platformInboxCount");
const control = route.name === "super-admin-control",
  review = route.name === "super-admin-review";
const ruleOpen = ref(false),
  forceOpen = ref(false),
  confirmMode = ref(false),
  confirmApproval = ref(""),
  ruleId = ref<string>();
function editRule(r?: SuperAlertRule) {
  ruleId.value = r?.id;
  alertName.value = r?.name || "";
  alertMetricKey.value = r?.metric_key || "overdue_items";
  alertThreshold.value = r?.threshold ?? 5;
  alertEnabled.value = r?.is_enabled ?? true;
  ruleOpen.value = true;
}
const jobs = ref<HTMLElement>(),
  failedJobs = computed(() => controlCenter.value?.jobs?.filter((j) => j.status === "failed").length || 0);
const auditOpen = ref(false),
  editing = ref(false),
  detail = ref<{ title: string; fields: Record<string, string | null> } | null>(null);
function openJob(job: SuperControlCenter["jobs"][number]) {
  detail.value = {
    title: formatActionLabel(job.job_type),
    fields: {
      Status: job.status,
      Created: formatDateTime(job.created_at),
      Updated: formatDateTime(job.updated_at),
      Details: JSON.stringify(job.details),
    },
  };
}
const preference = "itx:super:quick:" + getAuthState().userId;
const chosen = ref(shortcuts.slice(0, 4).map((s) => s.key)),
  draft = ref<string[]>([]);
try {
  const keys = JSON.parse(localStorage.getItem(preference) || "[]");
  const valid = shortcuts.filter((s) => Array.isArray(keys) && keys.includes(s.key));
  if (valid.length) chosen.value = valid.slice(0, 4).map((s) => s.key);
} catch {
  /* keep defaults */
}
function saveLinks() {
  chosen.value = draft.value;
  editing.value = false;
  try {
    localStorage.setItem(preference, JSON.stringify(chosen.value));
  } catch {
    showToast("Quick access", "Changes apply to this visit only.");
  }
}
const totals = computed(() => [
  { label: "Workspaces", value: dashboard.value?.total_workspaces, to: "workspaces" },
  { label: "Active", value: dashboard.value?.active_workspaces, to: "workspaces?status=active" },
  { label: "Suspended", value: dashboard.value?.suspended_workspaces, to: "workspaces?status=suspended" },
  { label: "Workspace admins", value: dashboard.value?.workspace_admins_count, to: "admins" },
  { label: "Active alerts", value: dashboard.value?.alert_events?.length ?? 0, to: "review?filter=Alerts" },
  {
    label: "Pending approvals",
    value: dashboard.value?.pending_approvals?.length ?? 0,
    to: "review?filter=Approvals",
  },
]);
const support = ref<SupportRequestListItem[]>([]),
  supportError = ref("");
const filters = ["All", "Alerts", "Approvals", "Support"];
const filter = ref(filters.find((f) => f === route.query.filter) || "All"),
  selected = ref(0),
  reading = ref(false);
const entries = computed(() => [
  ...(dashboard.value?.alert_events ?? []).map((a) => ({
    key: "a" + a.id,
    id: a.id,
    kind: "Alert",
    color: a.severity === "critical" ? "red" : "gold",
    name: a.name,
    sub: formatActionLabel(a.metric_key),
    details: { Severity: a.severity, Threshold: a.threshold, Current: a.current },
  })),
  ...(dashboard.value?.pending_approvals ?? []).map((a) => ({
    key: "p" + a.id,
    id: a.id,
    kind: "Approval",
    color: "gold",
    name: formatActionLabel(a.action_type),
    sub: formatDateTime(a.created_at),
    details: { "Requested by": a.requested_by, Status: a.status },
  })),
  ...support.value.map((a) => ({
    key: "s" + a.id,
    id: a.id,
    kind: "Support",
    color: "blue",
    name: a.subject,
    sub: a.requester_name,
    details: { Category: a.category, Status: a.status, Received: formatDateTime(a.created_at) },
  })),
]);
const queue = computed(() =>
  entries.value.filter((e) => filter.value === "All" || filter.value.startsWith(e.kind)),
);
const current = computed(() => queue.value[selected.value]);
function move(n: number) {
  if (!queue.value.length) return;
  selected.value = (selected.value + n + queue.value.length) % queue.value.length;
  requestAnimationFrame(() => document.querySelector(".split .selected")?.scrollIntoView({ block: "nearest" }));
}
function keys(e: KeyboardEvent) {
  if (
    !review ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    document.querySelector("[role=dialog],dialog[open],input:focus,textarea:focus,select:focus")
  )
    return;
  if (e.key === "j" || e.key === "k") move(e.key === "j" ? 1 : -1);
  if (e.key === "Escape") reading.value = false;
}
onMounted(() => document.addEventListener("keydown", keys));
onUnmounted(() => document.removeEventListener("keydown", keys));
async function loadSupport() {
  if (control) return;
  supportError.value = "";
  try {
    support.value = (await listSupportRequests()).requests.filter((r) =>
      ["open", "in_progress"].includes(r.status),
    );
  } catch {
    supportError.value = "Support requests unavailable.";
  }
}
const formatDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
};

const summarizeDetails = (details: Record<string, unknown>) => {
  const entries = Object.entries(details || {});
  if (!entries.length) return "-";
  return entries
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(" | ");
};

const loadDashboard = async () => {
  const data = await fetchSuperDashboard();
  dashboard.value = data;
  const statusOverride = (data.runtime_config?.system_status_override ?? {}) as {
    mode?: string;
  };
  if (typeof statusOverride.mode === "string") {
    statusOverrideMode.value = statusOverride.mode;
  }
};

const loadControlCenter = async () => {
  const data = await getControlCenter();
  controlCenter.value = data;
};

const loadAll = async () => {
  isLoading.value = true;
  error.value = "";
  try {
    await Promise.all([loadDashboard(), review ? Promise.resolve() : loadControlCenter(), loadSupport()]);
    if (inboxCount && !control) inboxCount.value = supportError.value ? undefined : entries.value.length;
    selected.value = Math.max(
      0,
      queue.value.findIndex((e) => e.key === route.query.entry),
    );
    reading.value = !!route.query.entry && !!queue.value.length;
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to load dashboard.");
  } finally {
    isLoading.value = false;
  }
};

const saveStatusOverride = async () => {
  isSaving.value = true;
  try {
    await setRuntimeConfig({
      key: "system_status_override",
      value: { mode: statusOverrideMode.value },
    });
    showToast("Saved", "System status override was updated.");
    await loadAll();
  } catch (err) {
    showToast("Save failed", toUserFacingErrorMessage(err, "Unable to save status override."));
  } finally {
    isSaving.value = false;
  }
};

const saveAlertRule = async () => {
  if (!alertName.value.trim() || !Number.isFinite(alertThreshold.value) || alertThreshold.value <= 0) {
    showToast("Invalid input", "Enter alert name and a threshold greater than zero.");
    return;
  }

  isSaving.value = true;
  try {
    await upsertAlertRule({
      id: ruleId.value,
      name: alertName.value.trim(),
      metric_key: alertMetricKey.value,
      threshold: alertThreshold.value,
      is_enabled: alertEnabled.value,
    });
    alertName.value = "";
    alertThreshold.value = 5;
    alertEnabled.value = true;
    ruleOpen.value = false;
    showToast("Saved", "Alert rule saved.");
    await loadAll();
  } catch (err) {
    showToast("Save failed", toUserFacingErrorMessage(err, "Unable to save alert rule."));
  } finally {
    isSaving.value = false;
  }
};

const forceTenantSignOut = async () => {
  const workspaceId = forceReauthWorkspaceId.value.trim();
  if (!workspaceId) {
    showToast("Invalid input", "Enter a tenant ID.");
    return;
  }

  isSaving.value = true;
  try {
    await forceWorkspaceReauth({ workspace_id: workspaceId });
    forceOpen.value = false;
    forceReauthWorkspaceId.value = "";
    showToast("Done", "Tenant sessions were invalidated.");
    await loadAll();
  } catch (err) {
    showToast("Action failed", toUserFacingErrorMessage(err, "Unable to force tenant re-login."));
  } finally {
    isSaving.value = false;
  }
};

const approve = async (id: string) => {
  isSaving.value = true;
  try {
    await approveRequest({ id });
    showToast("Approved", "Request approved.");
    await loadAll();
  } catch (err) {
    showToast("Approval failed", toUserFacingErrorMessage(err, "Unable to approve request."));
  } finally {
    isSaving.value = false;
  }
};

onMounted(() => {
  void loadAll();
});

onUnmounted(() => {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
});
</script>
