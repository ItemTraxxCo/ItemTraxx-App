<script setup lang="ts">
import { computed, provide, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { getAuthState } from "../../store/authState";
import { useRoute, useRouter } from "vue-router";
import { useTheme } from "../../composables/useTheme";
import Glyph from "../manager/Glyph.vue";
import SuperAdminSidebar from "./SuperAdminSidebar.vue";
import SuperAdminProfileMenu from "./SuperAdminProfileMenu.vue";
import { links, pathFor, shortcuts } from "./navigation";
import { listWorkspaces, type SuperWorkspace } from "../../services/superWorkspaceService";
import "../manager/manager.css";
import "../../styles/superadmin-ui.css";
import "../../styles/platform.css";

const route = useRoute();
const router = useRouter();
const auth = getAuthState();
watch(() => auth.hasSecondaryAuth, verified => {
  if (!verified && auth.isAuthenticated && auth.role === "super_admin") {
    void router.replace({ name: "super-auth", query: { reason: "verification-required" } });
  }
});
const { theme, toggleTheme, themeLabel } = useTheme();
const inboxCount = ref<number>();
provide("platformInboxCount", inboxCount);
const narrowScreen = ref(window.innerWidth <= 800);
const title = computed(() => links.find(([key]) => route.name === "super-admin-" + key)?.[1] ?? "Enterprise SSO");
const pinnedKey = "itemtraxx:super:rail";
const rail = ref(false),
  hover = ref(false),
  search = ref(false),
  mobile = ref(false),
  query = ref("");
const compact = computed(() => rail.value && !hover.value && !search.value && !mobile.value);
const side = ref<HTMLElement>(),
  field = ref<HTMLInputElement>(),
  trigger = ref<HTMLButtonElement>(),
  menu = ref<HTMLButtonElement>();
const workspaces = ref<SuperWorkspace[]>([]),
  failed = ref(false);
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const matches = computed(() => {
  const q = query.value.trim().toLowerCase();
  return [
    ...links.map(([key, label, icon]) => ({ label, icon, to: pathFor(key) })),
    ...shortcuts.filter((s) => s.label.startsWith("New ")),
    ...workspaces.value
      .filter((w) => !w.archived_at && w.account_category !== "individual")
      .map((w) => ({
        label: w.name,
        icon: "team",
        to: pathFor("workspaces") + "?workspace=" + encodeURIComponent(w.id),
      })),
  ]
    .filter((row) => row.label.toLowerCase().includes(q))
    .slice(0, 32);
});
function toggle() {
  if (mobile.value) {
    dismiss();
    return;
  }
  rail.value = !rail.value;
  hover.value = false;
  try {
    localStorage.setItem(pinnedKey, String(+rail.value));
  } catch {
    /* preference stays in memory */
  }
}
function dismiss() {
  const narrow = mobile.value;
  search.value = false;
  mobile.value = false;
  query.value = "";
  hover.value = false;
  nextTick(() => (narrow ? menu : trigger).value?.focus({ preventScroll: true }));
}
async function find() {
  search.value = true;
  mobile.value = window.innerWidth <= 800;
  await nextTick();
  field.value?.focus();
  failed.value = false;
  try {
    workspaces.value = await listWorkspaces("", "all");
  } catch {
    failed.value = true;
  }
}
function handle(e: KeyboardEvent) {
  if (document.querySelector(".sa-modal-backdrop,.stepup-overlay,dialog[open]")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (search.value) dismiss();
    else void find();
  } else if (e.key === "Escape" && (search.value || mobile.value)) {
    e.preventDefault();
    dismiss();
  } else if (search.value && field.value) {
    const rows = [field.value, ...side.value!.querySelectorAll<HTMLElement>("nav a")];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Enter" && index === 0) {
      e.preventDefault();
      rows[1]?.click();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
    }
  }
}
function resized() {
  narrowScreen.value = window.innerWidth <= 800;
  if (!narrowScreen.value) mobile.value = false;
  else if (search.value) mobile.value = true;
}
watch(
  () => route.fullPath,
  () => {
    search.value = mobile.value = false;
    query.value = "";
    window.scrollTo(0, 0);
  },
);
onMounted(() => {
  try {
    rail.value = localStorage.getItem(pinnedKey) === "1";
  } catch {
    /* no storage */
  }
  document.addEventListener("keydown", handle);
  window.addEventListener("resize", resized);
});
onUnmounted(() => {
  document.removeEventListener("keydown", handle);
  window.removeEventListener("resize", resized);
});
</script>
<template>
  <div class="manager sa-shell" :class="{ rail, compact, mobile }">
    <button v-if="mobile" class="mgr-shade" aria-label="Close menu" @click="dismiss" />
    <aside
      ref="side"
      :inert="narrowScreen && !mobile"
      class="mgr-side sa-side"
      :class="{ collapsed: compact }"
      @mouseenter="hover = true"
      @mouseleave="hover = false"
      @focusin="($event.target as HTMLElement).matches(':focus-visible') && (hover = true)"
      @focusout="!side?.contains($event.relatedTarget as Node) && (hover = false)"
    >
      <template v-if="search">
        <div class="searchbox">
          <button class="quiet" @click="dismiss"><Glyph name="back" /> Cancel <kbd>Esc</kbd></button>
          <input
            ref="field"
            v-model="query"
            type="search"
            autocomplete="off"
            aria-label="Search pages and records"
            placeholder="Search pages and records"
          />
        </div>
        <nav class="mgr-scroll" aria-label="Search results" data-session-replay-mask>
          <RouterLink v-for="row in matches" :key="row.to" :to="row.to" class="mgr-row" @click="dismiss"
            ><Glyph :name="row.icon" /><span>{{ row.label }}</span></RouterLink
          >
          <p v-if="failed">Workspace search unavailable.</p>
          <p v-if="!matches.length">No matching records.</p>
        </nav>
      </template>
      <template v-else>
        <div class="mgr-brand">
          <img src="/brand/logo-mark-96.png" width="23" alt="" /><span>ItemTraxx</span
          ><button
            class="quiet square"
            :aria-label="mobile ? 'Close navigation' : rail ? 'Pin sidebar' : 'Collapse sidebar'"
            @click="toggle"
          >
            <Glyph name="side" />
          </button>
        </div>
        <button ref="trigger" class="mgr-row mgr-search" aria-label="Search" @click="find">
          <Glyph name="search" /><span>Search</span><kbd>{{ mac ? "⌘" : "Ctrl" }} K</kbd>
        </button>
        <SuperAdminSidebar :collapsed="compact" @click="mobile = false" />
        <SuperAdminProfileMenu :collapsed="compact" host @opened="mobile = false" />
      </template>
    </aside>
    <div class="mgr-main sa-content" :inert="mobile">
      <header class="mgr-header">
        <button
          ref="menu"
          class="quiet square"
          aria-label="Open navigation"
          @click="
            mobile = true;
            nextTick(() => side?.querySelector('button')?.focus());
          "
        >
          <Glyph name="side" />
        </button>
        <div class="crumb"><Glyph name="shield" />Super admin</div>
        <span>/</span><strong>{{ title }}</strong>
        <button class="push quiet square" :aria-label="themeLabel" @click="toggleTheme">
          <Glyph :name="theme === 'dark' ? 'sun' : 'moon'" />
        </button>
      </header>
      <RouterView v-slot="{ Component }"><component :is="Component" :key="route.fullPath" /></RouterView>
    </div>
  </div>
</template>
