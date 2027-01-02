<template>
  <LoadingRows v-if="loading && !workspaces.length" split directory />
  <main v-else class="split directory" :class="{ reading }">
    <section>
      <div class="section-title">
        <h1>Workspaces</h1>
        <button class="quiet square" aria-label="New workspace" @click="creating = true">
          <Glyph name="plus" />
        </button>
      </div>
      <input
        v-model="search"
        type="search"
        placeholder="Find by name or slug"
        aria-label="Find by name or slug"
        @input="selected = null"
        @keyup.enter="load"
        @search="load"
      />
      <select v-model="status" aria-label="Workspace status" class="directory-status" @change="selected = null; load()">
        <option v-for="s in ['all', 'active', 'suspended', 'archived']" :key="s" :value="s">
          {{ s === "all" ? "All non-archived" : s === "archived" ? "View archived workspaces" : s[0].toUpperCase() + s.slice(1) }}
        </option>
      </select>
      <LoadingRows v-if="loading" />
      <button v-else-if="loadFailed" @click="load">Retry</button>
      <template v-else>
        <button
          v-for="row in visible"
          :key="row.id"
          class="line"
          :class="{ selected: row.id === workspace?.id }"
          @click="choose(row.id)"
        >
          <span class="mark"><Glyph name="team" /></span
          ><span class="text"
            ><b>{{ row.name }}</b
            ><small>{{ row.plan_code?.replaceAll("_", " ") || row.slug }} · {{ state(row) }}</small></span
          >
          <i class="dot push" :class="tone(row)" :title="state(row)" />
        </button>
        <p v-if="!visible.length" class="blank">No workspaces found.</p>
      </template>
    </section>
    <section class="reader">
      <button class="mobileback quiet" @click="reading = false"><Glyph name="back" />Back</button>
      <template v-if="workspace && !loadFailed && !loading">
        <div class="row">
          <span class="status"><i class="dot" :class="tone(workspace)" />{{ state(workspace) }}</span
          ><span class="muted">· {{ workspace.plan_code?.replaceAll("_", " ") || "Unassigned" }}</span
          ><button class="push" @click="managing = true">Manage <Glyph name="settings" /></button>
        </div>
        <AccountReader v-model:tab="tab" :workspace="workspace" :url="workspaceUrl(workspace.slug)"
          :dashboard="dashboard" :has-sso="ssoIds.has(workspace.id)" @edit="openEdit(workspace)" />
      </template>
      <p v-else-if="selected && !loading && !loadFailed" class="blank">Workspace unavailable. Select another workspace.</p>
    </section>
    <p v-if="message" role="status" v-app-toast-message>{{ message }}</p>
    <p v-if="error" role="alert" v-app-toast-error>{{ error }}</p>
    <PlatformDialog v-if="managing && workspace" :title="workspace.name" @close="managing = false">
      <button
        class="line"
        @click="
          managing = false;
          openEdit(workspace);
        "
      >
        Edit workspace
      </button>
      <button
        class="line"
        :disabled="saving"
        @click="
          action = 'Change status';
          managing = false;
        "
      >
        {{ workspace.status === "active" ? "Suspend" : "Activate" }}
      </button>
      <button
        class="line"
        :disabled="saving"
        @click="
          action = 'Reset primary password';
          managing = false;
        "
      >
        Reset primary password
      </button>
      <button
        class="line"
        :disabled="saving"
        @click="
          action = 'Reassign primary';
          managing = false;
        "
      >
        Reassign primary
      </button>
      <button
        class="line danger"
        :disabled="saving"
        @click="
          action = 'Archive';
          managing = false;
        "
      >
        Archive
      </button>
    </PlatformDialog>
    <PlatformDialog
      v-if="action && workspace"
      :title="action"
      @close="
        action = '';
        profileId = '';
      "
    >
      <p>{{ workspace.name }}</p>
      <label v-if="action === 'Reassign primary'">Workspace Admin profile ID<input v-model="profileId" /></label>
      <p v-else-if="action === 'Archive'">
        Data enters the configured grace period and its origin must be removed manually.
      </p>
      <p v-else-if="action === 'Change status'">
        {{ workspace.status === "active" ? "Suspend" : "Activate" }} this workspace?
      </p>
      <p v-else>Send a password reset link to the primary admin?</p>
      <template #actions
        ><button
          @click="
            action = '';
            profileId = '';
          "
        >
          Cancel</button
        ><button
          class="button-primary"
          :disabled="saving || (action === 'Reassign primary' && !profileId.trim())"
          @click="confirmAction(workspace)"
        >
          Confirm
        </button></template
      >
    </PlatformDialog>
    <PlatformDialog
      v-if="creating || editing"
      form
      wide
      :title="creating ? 'New workspace' : 'Edit workspace'"
      @close="closeForm"
    >
      <form id="workspace-policy" :inert="saving" @submit.prevent="creating ? create() : saveEdit()">
        <WorkspaceFields v-if="creating" v-model="draft" include-credentials />
        <WorkspaceFields v-else v-model="editDraft" />
      </form>
      <template #actions
        ><button :disabled="saving" @click="closeForm">Cancel</button
        ><button class="button-primary" :disabled="saving" type="submit" form="workspace-policy" :formnovalidate="coverageOnly">
          {{ creating ? "Create workspace" : "Save changes" }}
        </button></template
      >
    </PlatformDialog>
  </main>
</template>
<script setup lang="ts">
import Glyph from "../../components/manager/Glyph.vue";
import LoadingRows from "../../components/superadmin/LoadingRows.vue";
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import AccountReader from "./AccountReader.vue";
import { fetchSuperDashboard, type SuperDashboard } from "../../services/superAuditService";
import { listSsoWorkspaces } from "../../services/ssoOversight";
const ssoIds = ref(new Set<string>());
const params = new URLSearchParams(window.location.search);
const creating = ref(params.get("create") === "1"),
  managing = ref(false),
  reading = ref(params.has("workspace")),
  selected = ref(params.get("workspace")),
  tab = ref("Overview"),
  action = ref(""),
  profileId = ref(""),
  loadFailed = ref(false);
const state = (w: SuperWorkspace) => (w.archived_at ? "Archived" : w.status === "active" ? "Active" : "Suspended");
const tone = (w: SuperWorkspace) => (state(w) === "Active" ? "green" : "gold");
const visible = computed(() =>
  workspaces.value.filter((w) =>
    (status.value === "archived" ? !!w.archived_at : !w.archived_at && (status.value === "all" || w.status === status.value)) &&
    (w.name + " " + w.slug).toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
);
const workspace = computed(() => selected.value ? visible.value.find((w) => w.id === selected.value) : visible.value[0]);
const dashboard = ref<SuperDashboard>();

function choose(id: string) {
  selected.value = id;
  reading.value = true;
  tab.value = "Overview";
}
function closeForm() {
  if (saving.value) return;
  creating.value = false;
  editing.value = null;
  draft.value = blankDraft();
}
function confirmAction(w: SuperWorkspace) {
  if (action.value === "Reassign primary") {
    const id = profileId.value.trim();
    void run(async () => {
      await setPrimaryWorkspaceAdmin(w.id, id);
      await load();
    }, "Primary Workspace Admin reassigned.");
  } else if (action.value === "Archive")
    void run(async () => {
      await setWorkspaceStatus(w.id, "archived");
      selected.value = null;
      reading.value = false;
      tab.value = "Overview";
      await load();
    }, "Workspace archived. Remove its origin from Cloudflare and redeploy the worker.");
  else if (action.value === "Change status") void toggle(w);
  else void reset(w);
  action.value = "";
  profileId.value = "";
}
onMounted(() => {
  void load();
  void listSsoWorkspaces().then(rows => {
    ssoIds.value = new Set(rows.map(row => row.id));
  }).catch(() => ssoIds.value.clear());
  void fetchSuperDashboard()
    .then((v) => (dashboard.value = v))
    .catch(() => {
      dashboard.value = undefined;
    });
});
import { computed, defineComponent, h, onMounted, ref, type PropType } from "vue";
import {
  createWorkspace,
  listWorkspaces,
  sendPrimaryWorkspaceAdminReset,
  setPrimaryWorkspaceAdmin,
  setWorkspaceStatus,
  updateWorkspace,
  type SuperWorkspace,
  type WorkspacePolicyInput,
} from "../../services/superWorkspaceService";

type WorkspaceDraft = WorkspacePolicyInput & { name: string; slug: string; auth_email: string; password: string };
const defaultFlags = () => ({
  enable_notifications: true,
  enable_bulk_item_import: true,
  enable_bulk_borrower_tools: true,
  enable_status_tracking: true,
  enable_barcode_generator: true,
});
const blankDraft = (): WorkspaceDraft => ({
  name: "",
  slug: "",
  auth_email: "",
  password: "",
  account_category: "workspace",
  signed_paper_dpa: false,
  plan_code: "workspace_core",
  max_items: null,
  max_borrowers: null,
  checkout_due_hours: 72,
  feature_flags: defaultFlags(),
  contact_name: "",
  support_email: "",
  billing_email: "",
  billing_status: "draft",
  renewal_date: "",
  invoice_reference: "",
});

const WorkspaceFields = defineComponent({
  props: { modelValue: { type: Object as PropType<WorkspaceDraft>, required: true }, includeCredentials: Boolean },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    const update = (key: keyof WorkspaceDraft, value: unknown) =>
      emit("update:modelValue", { ...props.modelValue, [key]: value });
    const plans = computed(() =>
      props.modelValue.account_category === "education"
        ? [["education", "Education"]]
        : props.modelValue.account_category === "custom"
          ? [["custom", "Custom"]]
          : [
              ["workspace_core", "Workspace Core"],
              ["workspace_growth", "Workspace Growth"],
              ["workspace_enterprise", "Workspace Enterprise"],
            ],
    );
    const input = (label: string, key: keyof WorkspaceDraft, type = "text") =>
      h("label", [
        label,
        h("input", {
          type,
          required: ["name", "auth_email", "slug", "password"].includes(key),
          value: props.modelValue[key] ?? "",
          onInput: (event: Event) => update(key, (event.target as HTMLInputElement).value),
        }),
      ]);
    const flagLabels: Record<string, string> = {
      enable_notifications: "Notifications",
      enable_bulk_item_import: "Bulk item import",
      enable_bulk_borrower_tools: "Bulk borrower tools",
      enable_status_tracking: "Item status tracking",
      enable_barcode_generator: "Barcode generator",
    };
    return () =>
      h("div", { class: "fields" }, [
        input("Workspace name", "name"),
        input("Workspace slug", "slug"),
        ...(props.includeCredentials
          ? [
              input("Primary admin email", "auth_email", "email"),
              input("Temporary password", "password", "password"),
            ]
          : []),
        h("label", [
          "Account category",
          h(
            "select",
            {
              value: props.modelValue.account_category,
              onChange: (event: Event) => {
                const account_category = (event.target as HTMLSelectElement)
                  .value as WorkspaceDraft["account_category"];
                const plan_code =
                  account_category === "education"
                    ? "education"
                    : account_category === "custom"
                      ? "custom"
                      : "workspace_core";
                emit("update:modelValue", { ...props.modelValue, account_category, plan_code });
              },
            },
            [
              h("option", { value: "workspace" }, "Workspace"),
              h("option", { value: "education" }, "Education"),
              h("option", { value: "custom" }, "Custom"),
            ],
          ),
        ]),
        h("label", [
          "Plan",
          h(
            "select",
            {
              value: props.modelValue.plan_code ?? "",
              onChange: (event: Event) => update("plan_code", (event.target as HTMLSelectElement).value),
            },
            plans.value.map(([value, label]) => h("option", { value }, label)),
          ),
        ]),
        h("h3", "Usage limits"),
        h("label", [
          "Active item limit",
          h("input", {
            type: "number",
            min: 1,
            value: props.modelValue.max_items ?? "",
            placeholder: "Unlimited",
            onInput: (event: Event) => update("max_items", (event.target as HTMLInputElement).value || null),
          }),
        ]),
        h("label", [
          "Active borrower limit",
          h("input", {
            type: "number",
            min: 1,
            value: props.modelValue.max_borrowers ?? "",
            placeholder: "Unlimited",
            onInput: (event: Event) => update("max_borrowers", (event.target as HTMLInputElement).value || null),
          }),
        ]),
        h("label", [
          "Checkout due limit (hours)",
          h("input", {
            type: "number",
            min: 1,
            max: 720,
            value: props.modelValue.checkout_due_hours,
            onInput: (event: Event) =>
              update("checkout_due_hours", Number((event.target as HTMLInputElement).value)),
          }),
        ]),
        h("h3", "Contact and billing"),
        input("Contact name", "contact_name"),
        input("Support email", "support_email", "email"),
        input("Billing email", "billing_email", "email"),
        h("label", [
          "Billing status",
          h(
            "select",
            {
              value: props.modelValue.billing_status ?? "",
              onChange: (event: Event) => update("billing_status", (event.target as HTMLSelectElement).value),
            },
            ["draft", "active", "past_due", "canceled"].map((value) =>
              h("option", { value }, value.replace("_", " ")),
            ),
          ),
        ]),
        input("Renewal date", "renewal_date", "date"),
        input("Invoice reference", "invoice_reference"),
        h("fieldset", { class: "sa-flag-fieldset" }, [
          h("legend", "Legal"),
          h("label", { class: "sa-flag-row" }, [
            h("input", {
              type: "checkbox",
              class: "sa-flag-checkbox",
              checked: props.modelValue.signed_paper_dpa === true,
              disabled: typeof props.modelValue.signed_paper_dpa !== "boolean",
              "aria-describedby": "paper-dpa-help",
              onChange: (event: Event) => update("signed_paper_dpa", (event.target as HTMLInputElement).checked),
            }),
            h("span", "Signed paper DPA on file"),
          ]),
          h("small", { id: "paper-dpa-help", class: "muted" },
            typeof props.modelValue.signed_paper_dpa === "boolean"
              ? "While checked, the primary admin skips the Terms and DPA prompt, including future revisions."
              : "Paper DPA status unavailable. Reload before changing coverage."),
        ]),
        h("fieldset", { class: "sa-flag-fieldset" }, [
          h("legend", "Feature flags"),
          h(
            "div",
            { class: "sa-flag-grid" },
            Object.entries(flagLabels).map(([key, label]) =>
              h("label", { class: "sa-flag-row" }, [
                h("input", {
                  type: "checkbox",
                  class: "sa-flag-checkbox",
                  checked: props.modelValue.feature_flags[key] !== false,
                  onChange: (event: Event) =>
                    update("feature_flags", {
                      ...props.modelValue.feature_flags,
                      [key]: (event.target as HTMLInputElement).checked,
                    }),
                }),
                h("span", label),
              ]),
            ),
          ),
        ]),
      ]);
  },
});

const workspaces = ref<SuperWorkspace[]>([]),
  search = ref(""),
  status = ref(params.get("status") || "all"),
  message = ref(""),
  error = ref(""),
  loading = ref(false),
  saving = ref(false),
  editing = ref<SuperWorkspace | null>(null);
const draft = ref(blankDraft()),
  editDraft = ref(blankDraft());
// WorkspaceFields replaces the draft on every change. Keep the original
// values so a DPA-only save doesn't validate or rewrite unrelated settings.
const originalDraft = ref(blankDraft());
const coverageChanged = computed(() => !!editing.value &&
  editDraft.value.signed_paper_dpa !== originalDraft.value.signed_paper_dpa);
const coverageOnly = computed(() => coverageChanged.value &&
  (Object.keys(originalDraft.value) as (keyof WorkspaceDraft)[]).every(key =>
    key === "signed_paper_dpa" || editDraft.value[key] === originalDraft.value[key]));
const workspaceUrl = (slug: string) => `https://${slug}.app.itemtraxx.com`;
const run = async (operation: () => Promise<void>, success: string) => {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  message.value = "";
  try {
    await operation();
    message.value = success;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Workspace operation failed.";
  } finally {
    saving.value = false;
  }
};
let version = 0;
const load = async () => {
  const current = ++version;
  loading.value = true;
  loadFailed.value = false;
  error.value = "";
  try {
    const result = await listWorkspaces(search.value, status.value);
    if (current !== version) return;
    workspaces.value = result.filter((workspace) => workspace.account_category !== "individual");
  } catch (cause) {
    if (current !== version) return;
    loadFailed.value = true;
    error.value = cause instanceof Error ? cause.message : "Unable to load workspaces.";
  } finally {
    if (current === version) loading.value = false;
  }
};
const create = () => {
  return run(async () => {
    const requested = draft.value.signed_paper_dpa;
    const created = await createWorkspace(draft.value);
    creating.value = false;
    draft.value = blankDraft();
    await load();
    if (requested && created?.signed_paper_dpa !== true) {
      throw new Error("Workspace created, but paper DPA coverage was not confirmed. Check Edit workspace before handoff.");
    }
  }, "Workspace created. Add its exact origin to the Cloudflare allowlist before handoff.");
};
const openEdit = (workspace: SuperWorkspace) => {
  editing.value = workspace;
  const account_category =
    workspace.account_category === "education" || workspace.account_category === "custom"
      ? workspace.account_category
      : "workspace";
  editDraft.value = {
    ...blankDraft(),
    ...workspace,
    signed_paper_dpa: workspace.signed_paper_dpa,
    account_category,
    feature_flags: { ...defaultFlags(), ...(workspace.feature_flags ?? {}) },
  };
  originalDraft.value = editDraft.value;
};
const saveEdit = () =>
  editing.value &&
  run(async () => {
    const id = editing.value!.id;
    const { signed_paper_dpa, ...settings } = editDraft.value;
    const requested = coverageChanged.value ? signed_paper_dpa : undefined;
    const saved = await updateWorkspace(coverageOnly.value && requested !== undefined
      ? { id, signed_paper_dpa: requested }
      : { ...settings, id, ...(requested === undefined ? {} : { signed_paper_dpa: requested }) });
    if (requested !== undefined && (saved?.id !== id || saved.signed_paper_dpa !== requested)) {
      throw new Error("Paper DPA change was not confirmed. Reload and check the workspace before retrying.");
    }
    editing.value = null;
    await load();
  }, "Workspace updated. Redeploy the origin allowlist if its slug changed.");
const toggle = (workspace: SuperWorkspace) =>
  run(async () => {
    await setWorkspaceStatus(workspace.id, workspace.status === "active" ? "suspended" : "active");
    await load();
  }, "Workspace status updated.");
const reset = (workspace: SuperWorkspace) =>
  run(async () => {
    await sendPrimaryWorkspaceAdminReset(workspace.id);
  }, "Primary Workspace Admin reset link requested.");
</script>
