<script setup lang="ts">
import { onMounted, ref } from "vue";
import LoadingRows from "../../components/superadmin/LoadingRows.vue";

type Workspace = { name: string; connections: { protocol: string; verified: boolean }[] };
const rows = ref<Workspace[]>([]);
const loading = ref(true);
const failed = ref(false);
const origin = (import.meta.env.VITE_EDGE_PROXY_URL?.trim() || location.origin).replace(/\/+$/, "");

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    const response = await fetch(origin + "/api/itemtraxx/sso/providers", { credentials: "include", cache: "no-store" });
    if (!response.ok) throw new Error();
    const { oversight } = await response.json();
    if (!Array.isArray(oversight)) throw new Error();
    rows.value = oversight;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>

<template>
  <main class="page">
    <div class="section-title">
      <h1>Enterprise SSO oversight</h1>
      <RouterLink class="sa-btn" to="/super-admin/settings">Back to settings</RouterLink>
    </div>
    <p class="muted">Only workspace admins can change these connections.</p>
    <LoadingRows v-if="loading" />
    <div v-else-if="failed" class="row">
      <p role="alert">Couldn’t load SSO connections.</p>
      <button @click="load">Retry</button>
    </div>
    <p v-else-if="!rows.length" class="blank">No workspaces have SSO configured.</p>
    <section v-else aria-label="Workspaces with SSO" data-session-replay-mask>
      <details v-for="(workspace, index) in rows" :key="index">
        <summary>
          <b>{{ workspace.name }}</b>
          <span class="muted">{{ workspace.connections.length }} {{ workspace.connections.length === 1 ? "connection" : "connections" }}</span>
        </summary>
        <div v-for="(connection, i) in workspace.connections" :key="i" class="connection">
          <span>{{ connection.protocol }}</span>
          <span class="muted">{{ connection.verified ? "Domain verified" : "Domain unverified" }}</span>
        </div>
      </details>
    </section>
  </main>
</template>

<style scoped>
section { margin-top: 24px; }
details { border-bottom: 1px solid var(--line, #8883); }
summary, .connection { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 14px 10px; }
summary { cursor: pointer; border-radius: 7px; }
summary::-webkit-details-marker { display: none; }
summary:hover { background: #8881; }
summary::before { content: ""; border: solid currentColor; border-width: 0 1.5px 1.5px 0; width: 6px; height: 6px; transform: rotate(-45deg); margin-right: 6px; }
details[open] summary::before { transform: rotate(45deg); }
summary b { overflow-wrap: anywhere; flex: 1; }
.connection { padding: 8px 10px 12px 31px; justify-content: space-between; }
</style>
