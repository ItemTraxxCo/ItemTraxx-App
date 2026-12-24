<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import NotificationBell from "../NotificationBell.vue";
import CheckoutScanField from "../checkout/CheckoutScanField.vue";
import Dialog from "./Dialog.vue";
import Glyph from "./Glyph.vue";
import { createLayout, managerKey } from "./layout";
import { getAuthState } from "../../store/authState";
import { fetchItem } from "../../services/itemService";
import { fetchBorrowers } from "../../services/borrowerService";
import { useManagerContext } from "../../composables/useManagerContext";
import "./manager.css";
defineProps<{ logo: string; notifications: boolean; themeLabel: string }>();
defineEmits(["logout", "theme"]);
const config = createLayout();
provide(managerKey, config);
const { links, layout, save, flags, counts } = config;
const route = useRoute(), router = useRouter(), auth = getAuthState();
const { managerPath, managerRoot, isIndividualAccount } = useManagerContext();
const searching = ref(false),
  mobile = ref(false),
  hover = ref(false),
  panel = ref<"Account" | "Export" | "Archives" | "More tools">();
const query = ref(""), cursor = ref(0), loading = ref(false), failed = ref(false);
const field = ref<InstanceType<typeof CheckoutScanField>>();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const compact = computed(() => layout.collapsed && !hover.value && !searching.value && !mobile.value);
const panels = ["Export", "Archives", "More tools"] as const;
const panelIcons = ["export", "archives", "tools"];
const tools = computed(() => [
  { label: "Archived items", to: managerPath("/items?archives=1") },
  { label: "Archived borrowers", to: managerPath("/borrowers?archives=1") },
  { label: "Bulk item actions", to: managerPath("/items?bulk=1") },
  { label: "Bulk borrower actions", to: managerPath("/borrowers?bulk=1") },
  ...(flags.value?.enable_status_tracking === false
    ? []
    : [{ label: "Status history", to: managerPath("/item-status#history") }]),
  { label: "Offline downloads", to: links.value.find((l) => l.icon === "user")!.to + "#offline" },
]);
const destinations = computed(() => {
  return panel.value === "Archives" ? tools.value.slice(0, 2) : tools.value.slice(2);
});
function openPanel(name: typeof panels[number]) {
  if (name !== "Export") {
    panel.value = name;
    return;
  }
  dismiss();
  const here = links.value.some(l => ["box","people","log","status"].includes(l.icon) && l.to === route.path);
  if (here && !route.query.archives) void router.replace({query:{...route.query,export:"1"},hash:route.hash});
  else void router.push({path:managerPath("/items"),query:{export:"1",fromOverview:route.path===managerRoot.value?"1":undefined}});
}
type Result = { label: string; to: string; hint: string; icon: string };
const records = ref<Result[]>([]);
const results = computed(() =>
  [
    ...links.value,
    ...tools.value,
    ...config.shortcuts.value.filter((s) => ["item", "borrower"].includes(s.id)),
  ]
    .map((l) => ({ label: l.label, to: l.to, hint: "", icon: "icon" in l ? String(l.icon) : "tools" })).concat(records.value)
    .filter((r) => (r.label + " " + r.hint).toLowerCase().includes(query.value.toLowerCase().trim())).slice(
      0,
      60,
    )
);
let generation = 0;
async function search() {
  const version = ++generation;
  mobile.value = innerWidth <= 800;
  searching.value = true;
  panel.value = undefined;
  query.value = "";
  failed.value = false;
  loading.value = true;
  await nextTick();
  await nextTick();
  field.value?.focus();
  const [items, people] = await Promise.allSettled([fetchItem(), fetchBorrowers()]);
  if (version !== generation) return;
  failed.value = items.status === "rejected" || people.status === "rejected";
  records.value = [
    ...(items.status === "fulfilled"
      ? items.value.map((x) => ({ icon: "box", label: x.name, hint: x.barcode, to: managerPath("/items?detail=" + x.id) }))
      : []),
    ...(people.status === "fulfilled"
      ? people.value.map((x) => ({
        icon: "people", label: x.username,
        hint: x.borrower_id,
        to: managerPath("/borrowers?detail=" + x.id),
      }))
      : []),
  ];
  loading.value = false;
}
function dismiss() {
  generation++;
  query.value = "";
  searching.value = false;
  mobile.value = false;
  panel.value = undefined;
  records.value = [];
  cursor.value = 0;
}
function focusSidebar(e: FocusEvent) {
  if ((e.target as HTMLElement).matches(":focus-visible") && !searching.value) hover.value = true;
}
function leaveSidebar(e: MouseEvent) {
  hover.value = !!(e.currentTarget as HTMLElement).querySelector(":focus-visible");
}
function blurSidebar(e: FocusEvent) {
  const side = e.currentTarget as HTMLElement;
  if (!side.contains(e.relatedTarget as Node | null) && !side.matches(":hover")) hover.value = false;
}
function move(direction: number) {
  const count = results.value.length;
  if (!count) return;
  cursor.value = (cursor.value + direction + count) % count;
  document.getElementById("manager-result-" + cursor.value)?.scrollIntoView({ block: "nearest" });
}
function key(e: KeyboardEvent) {
  if (document.querySelector("dialog[open],.modal-backdrop")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    void search();
  }
  if (e.key === "Escape" && (mobile.value || searching.value)) dismiss();
}
watch(query, () => cursor.value = 0);
watch(() => route.fullPath, () => {
  dismiss();
  if (![managerPath("/items"), managerPath("/item-status")].includes(route.path)) {
    config.itemReturn.value = undefined;
  }
  if (route.hash === "#offline" || route.hash === "#history") {
    void nextTick(() => document.getElementById(route.hash.slice(1))?.scrollIntoView());
  }
});
onMounted(() => window.addEventListener("keydown", key));
onUnmounted(() => window.removeEventListener("keydown", key));
</script>
<template>
  <div class="manager" :class="{rail:layout.collapsed,compact,mobile}">
    <button v-if="mobile" class="mgr-shade" aria-label="Close navigation" @click="dismiss" />
    <aside class="mgr-side" @mouseenter="hover=true" @mouseleave="leaveSidebar" @focusin="focusSidebar" @focusout="blurSidebar">
      <template v-if="searching">
        <button class="mgr-row" @click="dismiss"><Glyph name="back"/>Cancel <kbd>Esc</kbd></button>
        <div @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
          <CheckoutScanField ref="field" v-model="query" label="Search" placeholder="Search" :invalid="false"
            :disabled="false" @scan="results[cursor] && router.push(results[cursor]!.to)" />
        </div>
        <div class="mgr-scroll" data-session-replay-mask>
          <small class="mgr-category">{{ query.trim() ? "Results" : "Pages and actions" }}</small>
    <RouterLink v-for="(result,n) in results" :id="'manager-result-'+n" :key="result.to" class="mgr-row" :class="{chosen:cursor===n}" :to="result.to" @click="dismiss">
     <Glyph :name="result.icon"/><span>{{ result.label }}<small>{{ result.hint }}</small></span>
    </RouterLink>
    <p v-if="loading">Searching…</p><button v-else-if="failed" @click="search">Retry search</button><p v-else-if="!results.length">No results</p>
   </div>
      </template>
      <template v-else>
        <div
          class="mgr-brand"><img src="/brand/logo-mark-96.png" width="23" height="23" alt=""/><span>ItemTraxx</span><button aria-label="Toggle sidebar" @click="mobile?dismiss():(hover=false,save({collapsed:!layout.collapsed}))"><Glyph name="side"/></button></div>
        <button class="mgr-row mgr-search" aria-label="Search"
          @click="search"><Glyph name="search"/><span>Search</span><kbd>{{ mac ? "⌘" : "Ctrl" }} K</kbd></button>
        <nav class="mgr-scroll">
          <template v-for="l in links" :key="l.icon">
            <small v-if="l.icon==='home'||l.icon===(isIndividualAccount?'scan':'back')"
              class="mgr-category">{{ l.icon !== "home" ? "Tools" : isIndividualAccount ? "Inventory" : "Workspace" }}</small>
            <button v-if="l.icon==='code'" class="mgr-row" aria-label="Export" title="Export" @click="openPanel('Export')"><Glyph name="export"/><span>Export</span></button>
            <RouterLink v-if="!['team','user'].includes(l.icon)" :aria-label="l.label" :title="l.label"
              class="mgr-row" :to="l.to"
              @click="dismiss"><Glyph :name="l.icon"/><span>{{ l.label }}</span>
              <small v-if="l.icon==='box'||l.icon==='people'">{{ counts[l.icon] }}</small>
            </RouterLink>
          </template>
          <button v-for="(name,i) in panels" :key="name" v-show="name !== 'Export' || !links.some(link => link.icon === 'code')" class="mgr-row" :aria-label="name" :title="name"
            @click="openPanel(name)"><Glyph :name="panelIcons[i]!"/><span>{{ name }}</span></button>
        </nav>
        <RouterLink v-if="!isIndividualAccount" class="mgr-row" aria-label="Workspace settings"
          :class="{ chosen: ['/admin/accounts', '/admin/settings/sso'].includes(route.path) }"
          to="/settings/organization"><Glyph name="team"/><span>Workspace settings</span></RouterLink>
        <button class="mgr-row mgr-profile" aria-label="Account menu" aria-haspopup="dialog"
          @click="panel='Account'"><Glyph name="user"/><span data-session-replay-mask>{{ auth.email }}<small>{{ isIndividualAccount ? "Individual" : "Workspace admin" }}</small></span><Glyph name="settings"/></button>
      </template>
    </aside>
    <Dialog v-if="panel" :title="panel==='Account' ? auth.email || 'Account' : panel" @close="panel=undefined">
      <template v-if="panel==='Account'">
        <RouterLink class="record menu-option" :to="isIndividualAccount?'/account/settings':'/settings/account'" @click="dismiss"><Glyph name="user"/>Account settings</RouterLink>
        <button class="record menu-option" @click="dismiss(); $emit('logout')">Sign out</button>
      </template>
      <RouterLink v-for="(t,i) in panel==='Account'?[]:destinations" :key="t.to" class="record menu-option" :to="t.to" @click="dismiss">
        <Glyph :name="t.to.includes('borrowers')?'people':t.to.includes('item-status')?'log':t.to.includes('#offline')?'export':'box'"/>
        <span>{{ t.label }}<small v-if="panel==='More tools' && i<2">{{ i===0?'Status, archive':'Archive borrowers' }}</small></span>
      </RouterLink>
    </Dialog>
    <div class="mgr-main" :inert="mobile">
      <header
        class="mgr-header"><button aria-label="Open navigation" @click="mobile=true"><Glyph name="side"/></button>
   <RouterLink :to="managerRoot"><Glyph name="team"/>{{ isIndividualAccount ? "My inventory" : "Workspace" }}</RouterLink>
   <span>/</span><strong>{{ links.find(l => l.to === route.path)?.label || String(route.meta.title).split("|")[0] }}</strong>
   <div style="flex:1"/><NotificationBell v-if="notifications&&flags?.enable_notifications!==false"/><button :aria-label="themeLabel" @click="$emit('theme')"><Glyph :name="themeLabel==='Light Mode'?'sun':'moon'"/></button>
  </header>
      <slot />
    </div>
  </div>
</template>
