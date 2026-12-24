<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import type { SuperWorkspace } from "../../services/superWorkspaceService";
import type { SuperDashboard } from "../../services/superAuditService";
import Admins from "./Admins.vue";
import TenantAccounts from "./TenantAccounts.vue";
import SuperItems from "./SuperItems.vue";
import SuperBorrowers from "./SuperBorrowers.vue";
import SuperLogs from "./SuperLogs.vue";
const tabs = ["Overview", "Accounts", "Items", "Borrowers", "Logs", "Billing & features"];
const billing = [
  "contact_name",
  "support_email",
  "billing_email",
  "billing_status",
  "renewal_date",
  "invoice_reference",
] as const;
const props = defineProps<{
  workspace: SuperWorkspace;
  individual?: boolean;
  hasSso?: boolean;
  url?: string;
  dashboard?: SuperDashboard;
}>();
defineEmits<{ edit: [] }>();
const tab = defineModel<string>("tab", { required: true });
const visibleTabs = computed(() => props.individual ? tabs.filter(t => t !== "Accounts") : tabs);
const metrics = computed(() => props.dashboard?.workspace_metrics?.find(m => m.workspace_id === props.workspace.id));
</script>
<template>
  <article :key="workspace.id">
    <h1>{{ workspace.name }}</h1>
    <span v-if="individual" class="muted" data-session-replay-mask>{{ workspace.primary_admin_email }}</span>
    <a v-else class="muted" :href="url" target="_blank" rel="noreferrer"
      >{{ workspace.slug }}.app.itemtraxx.com</a
    >
    <div class="tabs">
      <button v-for="t in visibleTabs" :key="t" :class="{ on: t === tab }" @click="tab = t">{{ t }}</button>
    </div>
    <template v-if="tab === 'Overview'">
      <div v-if="metrics" class="stats" style="--n: 4">
        <button class="stat" @click="tab = 'Items'">
          Items<b>{{ metrics.item_total }}</b>
        </button>
        <button class="stat" @click="tab = 'Borrowers'">
          Borrowers<b>{{ metrics.borrowers_total }}</b>
        </button>
        <button class="stat" @click="tab = 'Logs'">
          Checked out<b>{{ metrics.active_checkouts }}</b>
        </button>
        <button class="stat" @click="tab = 'Logs'">
          Overdue<b>{{ metrics.overdue_items }}</b>
        </button>
      </div>
      <div class="section-title">
        <h2>{{ individual ? "Account" : "Workspace" }} details</h2>
        <button class="quiet" @click="$emit('edit')">Edit</button>
      </div>
      <dl>
        <dt>{{ individual ? "Sign-in email" : "Primary admin" }}</dt>
        <dd data-session-replay-mask>{{ workspace.primary_admin_email || 'Not assigned' }}</dd>
        <template v-if="individual">
          <dt>Subscription</dt><dd>{{ workspace.plan_code?.replaceAll("_"," ") || "Unassigned" }}</dd>
          <dt>Renewal date</dt><dd>{{ workspace.renewal_date || "—" }}</dd>
          <dt>Created</dt><dd>{{ workspace.created_at?.slice(0,10) }}</dd>
        </template>
        <template v-else><dt>Classification</dt>
        <dd>{{ workspace.account_category }}</dd></template>
        <dt>{{ individual ? "Account" : "Workspace" }} ID</dt>
        <dd>{{ workspace.id }}</dd>
        <dt>Item limit</dt>
        <dd>{{ workspace.max_items ?? "Unlimited" }}</dd>
        <dt>Borrower limit</dt>
        <dd>{{ workspace.max_borrowers ?? "Unlimited" }}</dd>
        <dt>Checkout due</dt>
        <dd>{{ workspace.checkout_due_hours ? workspace.checkout_due_hours + " hours" : "—" }}</dd>
      </dl>
    </template>
    <template v-else-if="tab === 'Billing & features'">
      <div class="section-title">
        <h2>Billing</h2>
        <button class="quiet" @click="$emit('edit')">Edit</button>
      </div>
      <dl data-session-replay-mask>
        <template v-if="individual"><dt>Subscription</dt><dd>{{ workspace.plan_code?.replaceAll("_"," ") || "Unassigned" }}</dd></template>
        <template v-for="key in billing" :key="key"
          ><dt>{{ key.replaceAll("_", " ") }}</dt>
          <dd>{{ workspace[key] || "—" }}</dd></template
        >
      </dl>
      <h2>Feature flags</h2>
      <dl>
        <template v-for="(enabled, key) in workspace.feature_flags" :key="key"
          ><dt>
            {{
              String(key)
                .replace(/^enable_/, "")
                .replaceAll("_", " ")
            }}
          </dt>
          <dd>{{ enabled ? "Enabled" : "Disabled" }}</dd></template
        >
      </dl>
      <RouterLink v-if="!individual && hasSso" :to="{ path: '/super-admin/settings/sso', query: { workspace: workspace.id } }">Enterprise SSO oversight</RouterLink>
    </template>
    <template v-else-if="!individual && tab === 'Accounts'"
      ><Admins :scope="workspace.id" /><TenantAccounts :scope="workspace.id"
    /></template>
    <SuperItems v-else-if="tab === 'Items'" :scope="workspace.id" :current-workspace="workspace" />
    <SuperBorrowers v-else-if="tab === 'Borrowers'" :scope="workspace.id" :current-workspace="workspace" />
    <SuperLogs v-else :scope="workspace.id" :current-workspace="workspace" />
  </article>
</template>
