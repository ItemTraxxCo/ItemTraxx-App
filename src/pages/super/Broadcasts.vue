<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Broadcasts</h1>
        <p class="sa-toolbar-sub">Push a message banner to all users until they dismiss it.</p>
      </div>
      <button class="button-primary" @click="compose = 'broadcast'">
        {{ published ? "Edit broadcast" : "New broadcast" }}
      </button>
    </div>

    <LoadingRows v-if="pending" />
    <template v-else>
      <section class="sep">
        <div class="section-title">
          <h2>Broadcast message</h2>
          <span class="status"
            ><i class="dot" :class="publishedEnabled ? 'green' : ''" />{{ publishedEnabled ? "Enabled" : "Disabled" }}</span
          >
        </div>
        <p>{{ published || "No broadcast message." }}</p>
        <p class="muted" v-if="lastUpdated">
          {{ publishedEnabled ? "Enabled" : "Disabled" }} · {{ publishedLevel }} · {{ formatDateTime(lastUpdated) }}
        </p>
      </section>
      <section class="sep">
        <div class="section-title">
          <h2>Tenant notifications</h2>
          <button class="button-primary" @click="compose = 'update'">Publish update</button>
        </div>
        <div class="line" v-for="(entry, i) in activeUpdates" :key="i">
          <span class="text"
            ><b>{{ entry.title }}</b
            ><small>{{ entry.message }}</small></span
          >
        </div>
        <p v-if="!activeUpdates.length" class="muted">No active updates.</p>
      </section>
    </template>
    <PlatformDialog
      form
      v-if="!pending && compose === 'broadcast'"
      title="Broadcast message"
      @close="cancelBroadcast"
    >
      <p class="muted">Shown to all signed-in users until dismissed.</p>
      <form class="broadcast-editor" @submit.prevent="saveBroadcast">
        <label>
          Message · 500 characters maximum
          <textarea
            v-model="message"
            rows="4"
            maxlength="500"
            placeholder="System maintenance starts at 9 PM ET."
          />
        </label>
        <div class="pair">
          <label>
            Severity
            <select v-model="level">
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
          </label>
          <label>
            Status
            <select v-model="enabled">
              <option :value="true">Enabled</option>
              <option :value="false">Disabled</option>
            </select>
          </label>
        </div>
        <div class="panel-actions">
          <button v-if="published" type="button" class="sa-btn" :disabled="isSaving" @click="clearBroadcast">
            Disable broadcast
          </button>
          <button type="button" @click="cancelBroadcast">Cancel <kbd>Esc</kbd></button>
          <button type="submit" class="sa-btn primary" :disabled="isSaving">Save broadcast</button>
        </div>
      </form>
      <p class="form-meta" v-if="lastUpdated">Last updated: {{ formatDateTime(lastUpdated) }}</p>
    </PlatformDialog>

    <PlatformDialog
      form
      v-if="!pending && compose === 'update'"
      title="Tenant Notification Update"
      @close="compose = ''"
    >
      <form class="form" @submit.prevent="saveWorkspaceUpdate">
        <label>
          Title
          <input v-model="updateTitle" type="text" maxlength="80" placeholder="What changed?" />
        </label>
        <label>
          Message
          <textarea
            v-model="updateMessage"
            rows="3"
            maxlength="240"
            placeholder="Short update shown in workspace notification bell."
          />
        </label>
        <label>
          Severity
          <select v-model="updateLevel">
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
        </label>
        <label>
          Optional link
          <input v-model="updateLinkUrl" type="url" placeholder="https://status.itemtraxx.com/" />
        </label>
        <div class="panel-actions">
          <button type="submit" class="sa-btn primary" :disabled="isSaving">Publish Update</button>
          <button type="button" class="sa-btn" :disabled="isSaving" @click="clearWorkspaceUpdates">
            Clear Updates
          </button>
        </div>
      </form>
      <p class="form-meta">
        {{ activeUpdates.length }} active update{{ activeUpdates.length === 1 ? "" : "s" }} (newest
        {{ MAX_WORKSPACE_UPDATES }} are kept; publishing adds to the list).
      </p>
    </PlatformDialog>

    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import LoadingRows from "../../components/superadmin/LoadingRows.vue";
const compose = ref(new URLSearchParams(location.search).has("create") ? "broadcast" : "");
const pending = ref(true);
const published = ref("");
import { onMounted, onUnmounted, ref } from "vue";
import { getControlCenter, setRuntimeConfig } from "../../services/superOps/controlCenter";
import { toUserFacingErrorMessage } from "../../services/appErrors";

const message = ref("");
const level = ref<"info" | "warning" | "critical">("info");
const enabled = ref(true);
const publishedLevel = ref(level.value);
const publishedEnabled = ref(false);
function rememberBroadcast() {
  published.value = message.value;
  publishedLevel.value = level.value;
  publishedEnabled.value = enabled.value;
}
function cancelBroadcast() {
  message.value = published.value;
  level.value = publishedLevel.value;
  enabled.value = publishedEnabled.value;
  compose.value = "";
}
const isSaving = ref(false);
const lastUpdated = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const updateTitle = ref("");
const updateMessage = ref("");
const updateLevel = ref<"info" | "warning" | "critical">("info");
const updateLinkUrl = ref("");
const MAX_WORKSPACE_UPDATES = 5;
const activeUpdates = ref<Array<Record<string, unknown>>>([]);
let toastTimer: number | null = null;

const showToast = (title: string, body: string) => {
  toastTitle.value = title;
  toastMessage.value = body;
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastTimer = null;
  }, 4000);
};

const formatDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
};

const loadCurrent = async () => {
  try {
    const data = await getControlCenter();
    const raw = (data.runtime_config?.broadcast_message ?? {}) as Record<string, unknown>;
    message.value = typeof raw.message === "string" ? raw.message : "";
    level.value = raw.level === "warning" || raw.level === "critical" ? raw.level : "info";
    enabled.value = raw.enabled === true;
    lastUpdated.value = typeof raw.updated_at === "string" ? raw.updated_at : "";
    const rawUpdates = (data.runtime_config?.workspace_updates ?? {}) as Record<string, unknown>;
    activeUpdates.value =
      rawUpdates.enabled !== false && Array.isArray(rawUpdates.items)
        ? rawUpdates.items.filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
        : [];
  } catch (err) {
    showToast("Load failed", toUserFacingErrorMessage(err, "Unable to load broadcast settings."));
  }
};

const saveBroadcast = async () => {
  if (enabled.value && !message.value.trim()) {
    showToast("Invalid input", "Enter a message or disable the broadcast.");
    return;
  }

  isSaving.value = true;
  try {
    const nowIso = new Date().toISOString();
    await setRuntimeConfig({
      key: "broadcast_message",
      value: {
        enabled: enabled.value,
        message: message.value.trim(),
        level: level.value,
        updated_at: nowIso,
      },
    });
    compose.value = "";
    rememberBroadcast();
    lastUpdated.value = nowIso;
    showToast("Saved", "Broadcast settings updated.");
  } catch (err) {
    showToast("Save failed", toUserFacingErrorMessage(err, "Unable to save broadcast settings."));
  } finally {
    isSaving.value = false;
  }
};

const clearBroadcast = async () => {
  isSaving.value = true;
  try {
    const nowIso = new Date().toISOString();
    await setRuntimeConfig({
      key: "broadcast_message",
      value: {
        enabled: false,
        message: "",
        level: "info",
        updated_at: nowIso,
      },
    });
    enabled.value = false;
    message.value = "";
    level.value = "info";
    compose.value = "";
    rememberBroadcast();
    lastUpdated.value = nowIso;
    showToast("Disabled", "Broadcast disabled.");
  } catch (err) {
    showToast("Action failed", toUserFacingErrorMessage(err, "Unable to disable broadcast."));
  } finally {
    isSaving.value = false;
  }
};

const saveWorkspaceUpdate = async () => {
  if (!updateMessage.value.trim()) {
    showToast("Invalid input", "Enter an update message.");
    return;
  }
  const linkUrl = updateLinkUrl.value.trim();
  if (linkUrl && !/^https:\/\/\S+$/i.test(linkUrl)) {
    showToast("Invalid input", "Links must start with https://.");
    return;
  }

  isSaving.value = true;
  try {
    const nowIso = new Date().toISOString();
    // Prepend instead of replacing so earlier updates stay visible to
    // workspaces until they age out of the list or are cleared.
    const items = [
      {
        id: crypto.randomUUID(),
        title: updateTitle.value.trim() || "Product update",
        message: updateMessage.value.trim(),
        level: updateLevel.value,
        link_url: linkUrl || null,
        created_at: nowIso,
      },
      ...activeUpdates.value,
    ].slice(0, MAX_WORKSPACE_UPDATES);
    await setRuntimeConfig({
      key: "workspace_updates",
      value: {
        enabled: true,
        items,
        updated_at: nowIso,
      },
    });
    activeUpdates.value = items;
    compose.value = "";
    showToast("Published", "Tenant notification update published.");
    updateTitle.value = "";
    updateMessage.value = "";
    updateLevel.value = "info";
    updateLinkUrl.value = "";
  } catch (err) {
    showToast("Save failed", toUserFacingErrorMessage(err, "Unable to publish update."));
  } finally {
    isSaving.value = false;
  }
};

const clearWorkspaceUpdates = async () => {
  isSaving.value = true;
  try {
    await setRuntimeConfig({
      key: "workspace_updates",
      value: {
        enabled: false,
        items: [],
        updated_at: new Date().toISOString(),
      },
    });
    activeUpdates.value = [];
    compose.value = "";
    showToast("Cleared", "Tenant notification updates cleared.");
  } catch (err) {
    showToast("Action failed", toUserFacingErrorMessage(err, "Unable to clear workspace updates."));
  } finally {
    isSaving.value = false;
  }
};

onMounted(() => {
  void loadCurrent().finally(() => {
    pending.value = false;
    rememberBroadcast();
  });
});

onUnmounted(() => {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
});
</script>

<style scoped>
.page {
  max-width: 1000px;
  margin: 0 auto;
  padding: 2rem;
}

.page-nav {
  margin-bottom: 1.5rem;
}

.page-nav-quick {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-top: 0.75rem;
}

.panel-actions {
  display: flex;
  gap: 0.5rem;
  margin-top: 1rem;
}

.form {
  display: grid;
  gap: 1rem;
}

.form label {
  display: grid;
  gap: 0.35rem;
  font-size: 0.85rem;
}

.form input,
.form textarea,
.form select {
  font: inherit;
  padding: 0.5rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
}

.form textarea {
  resize: vertical;
}

.form-meta {
  font-size: 0.8rem;
  color: var(--muted);
  margin-top: 0.75rem;
}

.toast {
  position: fixed;
  bottom: 1rem;
  right: 1rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem;
  background: var(--surface);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  z-index: 50;
  max-width: 300px;
}

.toast-title {
  font-weight: 600;
  font-size: 0.85rem;
  margin-bottom: 0.25rem;
}

.toast-body {
  font-size: 0.8rem;
  color: var(--muted);
}
</style>
