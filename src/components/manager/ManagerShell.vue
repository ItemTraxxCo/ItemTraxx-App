<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import NotificationBell from "../NotificationBell.vue";
import CheckoutScanField from "../checkout/CheckoutScanField.vue";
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
const { links, layout, save, flags } = config;
const route = useRoute(), router = useRouter(), auth = getAuthState();
const { managerPath, managerRoot, isIndividualAccount } = useManagerContext();
const searching = ref(false),
  mobile = ref(false),
  hover = ref(false),
  account = ref(false),
  more = ref(false);
const query = ref(""), cursor = ref(0), loading = ref(false), failed = ref(false);
const field = ref<InstanceType<typeof CheckoutScanField>>();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const compact = computed(() => layout.collapsed && !hover.value && !searching.value && !mobile.value);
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
type Result = { label: string; to: string; hint: string };
const records = ref<Result[]>([]);
const results = computed(() =>
  [
    ...links.value,
    ...tools.value,
    ...config.shortcuts.value.filter((s) => ["item", "borrower"].includes(s.id)),
  ]
    .map((l) => ({ label: l.label, to: l.to, hint: "" })).concat(records.value)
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
  account.value = false;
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
      ? items.value.map((x) => ({ label: x.name, hint: x.barcode, to: managerPath("/items?detail=" + x.id) }))
      : []),
    ...(people.status === "fulfilled"
      ? people.value.map((x) => ({
        label: x.username,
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
  searching.value =
    mobile.value =
    account.value =
    hover.value =
      false;
  records.value = [];
  cursor.value = 0;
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
  if (e.key === "Escape" && (mobile.value || searching.value || account.value)) dismiss();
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
    <aside class="mgr-side" @mouseenter="hover=true" @mouseleave="hover=false" @focusin="hover=true">
      <template v-if="searching">
        <button class="mgr-row" @click="dismiss"><Glyph name="back"/>Cancel <kbd>Esc</kbd></button>
        <div @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
          <CheckoutScanField ref="field" v-model="query" label="Search" placeholder="Search" :invalid="false"
            :disabled="false" @scan="results[cursor] && router.push(results[cursor]!.to)" />
        </div>
        <div class="mgr-scroll" data-session-replay-mask>
    <RouterLink v-for="(result,n) in results" :id="'manager-result-'+n" :key="result.to" class="mgr-row" :class="{chosen:cursor===n}" :to="result.to" @click="dismiss">
     <span>{{ result.label }}<small>{{ result.hint }}</small></span>
    </RouterLink>
    <p v-if="loading">Searching…</p><button v-else-if="failed" @click="search">Retry search</button><p v-else-if="!results.length">No results</p>
   </div>
      </template>
      <template v-else>
        <div
          class="mgr-brand"><img :src="logo" alt="ItemTraxx"/><button aria-label="Toggle sidebar" @click="mobile?dismiss():(hover=false,save({collapsed:!layout.collapsed}))"><Glyph name="side"/></button></div>
        <button class="mgr-row mgr-search" aria-label="Search"
          @click="search"><Glyph name="search"/><span>Search</span><kbd>{{ mac ? "⌘" : "Ctrl" }} K</kbd></button>
        <nav class="mgr-scroll">
          <template v-for="l in links" :key="l.icon">
            <small v-if="l.icon==='home'||l.icon==='back'"
              class="mgr-category">{{ l.icon === "back" ? "Tools" : isIndividualAccount ? "Inventory" : "Workspace" }}</small>
            <RouterLink v-if="!['team','user'].includes(l.icon)" :aria-label="l.label" :title="l.label"
              class="mgr-row" :to="l.to"
              @click="dismiss"><Glyph :name="l.icon"/><span>{{ l.label }}</span></RouterLink>
          </template>
          <button class="mgr-row" aria-label="More tools" :aria-expanded="more"
            @click="more=!more"><Glyph name="tools"/><span>More tools</span><Glyph name="down"/></button>
          <template v-if="more&&!compact">
            <RouterLink v-for="t in tools" :key="t.to" class="mgr-row mgr-sub"
              :to="t.to">{{ t.label }}</RouterLink>
          </template>
        </nav>
        <RouterLink v-if="!isIndividualAccount" class="mgr-row" aria-label="Workspace settings"
          to="/settings/organization"><Glyph name="team"/><span>Workspace settings</span></RouterLink>
        <template
          v-if="account&&!compact"><RouterLink class="mgr-row" :to="isIndividualAccount?'/account/settings':'/settings/account'">Account settings</RouterLink><button class="mgr-row" @click="$emit('logout')">Sign out</button></template>
        <button class="mgr-row mgr-profile" aria-label="Account menu" :aria-expanded="account"
          @click="account=!account"><Glyph name="user"/><span data-session-replay-mask>{{ auth.email }}<small>{{ isIndividualAccount ? "Individual" : "Workspace admin" }}</small></span><Glyph name="settings"/></button>
      </template>
    </aside>
    <div class="mgr-main" :inert="mobile">
      <header
        class="mgr-header"><button aria-label="Open navigation" @click="mobile=true"><Glyph name="side"/></button>
   <RouterLink :to="managerRoot">Overview</RouterLink><span v-if="route.path!==managerRoot"> / {{ links.find((l) => l.to === route.path)?.label || String(route.meta.title).split("|")[0] }}</span>
   <div style="flex:1"/><NotificationBell v-if="notifications&&flags?.enable_notifications!==false"/><button :aria-label="themeLabel" @click="$emit('theme')"><Glyph name="moon"/></button>
  </header>
      <slot />
    </div>
  </div>
</template>
