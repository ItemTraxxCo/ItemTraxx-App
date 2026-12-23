<template>
  <main class="page overview">
    <div class="spread">
      <h1>{{ isIndividualAccount ? "My inventory" : "Workspace overview" }}</h1>
      <RouterLink v-if="isIndividualAccount" class="button-link button-primary checkout-link" to="/checkout"><Glyph name="back"/> Back to checkout</RouterLink>
    </div>
    <div class="counts">
      <RouterLink v-for="s in stats" :key="s.label" :to="managerPath(s.path)">
        {{ s.label }}
        <strong v-if="loading" class="count-loader" aria-label="Loading"><span class="mgr-bone" /></strong>
        <strong v-else>{{ itemsFailed && s.path.startsWith("/items") ? "—" : s.count ?? "—" }}</strong>
      </RouterLink>
    </div>
    <div
      class="spread"><h2>Quick access</h2><button class="quiet" @click="editing=true"><Glyph name="settings"/> Edit</button></div>
    <div class="tiles">
      <button v-for="s in selected" :key="s.id"
        @click="s.to ? router.push(s.to + (s.to.endsWith('?add=1') ? '&origin=home' : '')) : router.push({path:managerPath('/items'),query:{export:'1',fromOverview:'1'}})"><Glyph :name="s.icon"/>{{ s.label }}<Glyph name="right"/></button>
    </div>
    <div v-if="failed"
      role="alert">Some inventory data couldn’t load. <button @click="load">Retry</button></div>
    <div class="columns" data-session-replay-mask>
      <section>
        <div class="spread">
          <h2>Recent activity</h2>
          <RouterLink :to="managerPath('/logs')">View log <Glyph name="right"/></RouterLink>
        </div>
        <div v-if="loading" role="status" aria-label="Loading recent activity">
          <div v-for="n in 6" :key="n" class="record pending-event" aria-hidden="true">
            <span><i class="mgr-bone" /><i class="mgr-bone" /></span>
            <i class="mgr-bone" />
          </div>
        </div>
        <button v-for="log in (loading ? [] : logs.slice(0,6))" :key="log.id" class="record" @click="active=log">
          <Glyph :class="{returned:log.action_type?.endsWith('return')}" :name="log.action_type==='checkout'?'out':'in'" />
          <span>{{ log.item?.name || "Archived item" }}<small>{{ activityLabel(log.action_type) }} {{ log.borrower?.username || "—" }}</small></span>
          <time>{{ when(log.action_time) }}</time>
        </button>
        <p v-if="!loading&&!logs.length&&!failed">No transactions yet.</p>
      </section>
      <section v-if="flags?.enable_status_tracking!==false">
        <div class="spread">
          <h2>Needs attention</h2>
          <RouterLink aria-label="Item status" :to="managerPath('/item-status')"><Glyph name="out"/></RouterLink>
        </div>
        <div v-if="loading" role="status" aria-label="Loading items needing attention">
          <div v-for="n in 5" :key="n" class="record pending-issue" aria-hidden="true">
            <i class="mgr-bone" /><i class="mgr-bone" />
          </div>
        </div>
        <button v-for="x in (loading ? [] : flagged.slice(0,5))" :key="x.id" class="record" @click="attention=x">
     <span>{{ x.name }}</span><small class="status-label" :class="x.status">{{ formatItemStatus(x.status) }}</small>
    </button>
        <p v-if="!loading&&!flagged.length&&!failed">No flagged items.</p>
      </section>
    </div>
    <Transaction v-if="active" :log="active" overview @close="active=null" />
    <Dialog v-if="attention" class="item-detail attention" :title="attention.name" @close="attention=null">
      <template #heading>
        <div class="attention-links">
          <span class="status-label" :class="attention.status">{{ formatItemStatus(attention.status) }}</span>
          <RouterLink :to="{path:managerPath('/item-status'),query:{detail:attention.id,origin:'home'}}">Open in Item status ↗</RouterLink>
        </div>
      </template>
      <h2 class="item-name">{{ attention.name }}</h2>
      <dl class="facts"><dt>Barcode</dt><dd>{{ attention.barcode }}</dd>
        <dt>Serial number</dt><dd>{{attention.serial_number || '—'}}</dd></dl>
      <p v-if="attention.notes">{{ attention.notes }}</p>
      <HistoryLinks :item="attention.id" summary show-last-borrower/>
      <div class="mgr-actions">
        <RouterLink class="button-link" :to="{path:managerPath('/items'),query:{edit:attention.id,origin:'home'}}">Edit item</RouterLink>
      </div>
    </Dialog>
    <Dialog v-if="editing" title="Quick access" @close="editing=false">
      <p class="dialog-subtitle">Select up to four shortcuts.</p>
      <button v-for="s in shortcuts" :key="s.id" class="record menu-option"
        :aria-pressed="layout.shortcuts.includes(s.id)"
        :disabled="selected.length>=4&&!layout.shortcuts.includes(s.id)" @click="toggle(s.id)">
    <Glyph :name="s.icon"/><span>{{ s.label }}</span><Glyph v-if="layout.shortcuts.includes(s.id)" name="check"/>
   </button>
    </Dialog>
  </main>
</template>
<script setup lang="ts">
import { activityTime as when } from "../../../components/manager/activityTime";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useManagerContext } from "../../../composables/useManagerContext";
import { useUndoToast } from "../../../composables/useUndoToast";
import { showAppToast } from "../../../store/appToast";
import { fetchItem, fetchItemLogs, restoreItem, type ItemLog, type ItemRecord } from "../../../services/itemService";
import { fetchWorkspaceSettings } from "../../../services/adminOpsService";
import { formatActionLabel } from "../../../utils/actionLabel";
import { formatItemStatus } from "../../../utils/itemStatus";
import { useLayout } from "../../../components/manager/layout";
import Glyph from "../../../components/manager/Glyph.vue";
import Dialog from "../../../components/manager/Dialog.vue";
import HistoryLinks from "../../../components/manager/HistoryLinks.vue";
import Transaction from "../../../components/manager/Transaction.vue";

const { layout, shortcuts, save, flags, archivedFromOverview, counts: directoryCounts } = useLayout();
const { offerUndo } = useUndoToast();
const { managerPath, isIndividualAccount } = useManagerContext();
const router = useRouter();
const items = ref<ItemRecord[]>([]), logs = ref<ItemLog[]>([]), borrowers = ref<number>();
const itemsFailed = ref(false);
const loading = ref(true), failed = ref(false), editing = ref(false);
const active = ref<ItemLog | null>(null), attention = ref<ItemRecord | null>(null);
const flagged = computed(() => items.value.filter((x) => !["checked_out", "available"].includes(x.status)));
const stats = computed(() => [
  { label: "Total items", path: "/items", count: items.value.length },
  {
    label: "Available",
    path: "/items?status=available",
    count: items.value.filter((x) => x.status === "available").length,
  },
  {
    label: "Checked out",
    path: "/items?status=checked_out",
    count: items.value.filter((x) => x.status === "checked_out").length,
  },
  { label: "Borrowers", path: "/borrowers", count: borrowers.value },
]);
const selected = computed(() => layout.shortcuts.flatMap((id) => shortcuts.value.filter((s) => s.id === id)));
function toggle(id: string) {
  const ids = selected.value.map((s) => s.id);
  save({ shortcuts: ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id] });
}
function activityLabel(action: string) {
  if (action === "checkout") return "Checked out to";
  if (action === "return") return "Returned by";
  return formatActionLabel(action) + " ·";
}
async function load() {
  loading.value = true;
  failed.value = false;
  const results = await Promise.allSettled([
    fetchItem().then((v) => items.value = v),
    fetchItemLogs({ limit: 6 }).then((v) => logs.value = v),
    fetchWorkspaceSettings().then((v) => borrowers.value = v.active_borrowers),
  ]);
  itemsFailed.value = results[0].status === "rejected";
  if (results[2].status === "rejected") borrowers.value = undefined;
  failed.value = results.some((r) => r.status === "rejected");
  loading.value = false;
}
onMounted(() => {
  const initial = load();
  const archived = archivedFromOverview?.value;
  if (!archived) return;
  archivedFromOverview.value = undefined;
  offerUndo("Item archived", `${archived.name} was archived.`, async () => {
    const restored = await restoreItem(archived.id);
    await initial;
    items.value = [restored, ...items.value.filter(row => row.id !== restored.id)];
    directoryCounts.box = items.value.length;
    showAppToast("Success", "Item restored.", "success");
  });
});
</script>
<style scoped>
.counts, .tiles, .columns {
  display: grid;
  grid-template-columns: repeat(4,minmax(0,1fr));
}
.counts {
  margin: 30px 0 20px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--border);
}
.counts a {
  border-radius: 7px;
  transition: background-color .14s;
  padding: 4px 0;
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
}
.counts strong {
  display: block;
  margin-top: 4px;
  color: var(--text);
  font-size: 29px;
  font-weight: 500;
  letter-spacing: -.05em;
}
.count-loader {
  width: 2ch;
  height: 1.45em;
  align-content: center;
}
.count-loader .mgr-bone { height: 21px; }
.counts a:nth-child(even) .count-loader { width: 1ch; }
.columns .record.pending-event { padding-left: 48px; min-height: 54px; }
.pending-event span { display: grid; gap: 7px; }
.pending-event span i:first-child, .pending-issue i:first-child { width: 12ch; max-width: 80%; }
.pending-event span i:last-child { width: 19ch; height: 9px; }
.pending-event > i { width: 7ch; height: 9px; }
.columns section:last-child .record:has(.status-label), .pending-issue { min-height: 45px; }
.pending-issue { justify-content: space-between; }
.pending-issue i:last-child { width: 8ch; height: 9px; }
.record:nth-child(even) i:first-child { width: 9ch; }
.record:nth-child(3n) i:first-child { width: 15ch; }
.tiles {
  gap: 10px;
  margin-top: 10px;
}
.overview .tiles button {
  display: flex;
  gap: 9px;
  align-items: center;
  min-height: 50px;
  padding: 8px 13px;
  font-weight: 500;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--border);
  box-shadow: none;
  --button-radius: 9px;
}
@media (hover: hover) {
  .overview .tiles button:hover, .counts a:hover, .columns a:hover { background: var(--hover); }
  .columns a:hover { color: var(--text); }
}
.tiles svg:last-child { margin-left: auto; color: var(--muted); width: 14px; }
.columns {
  grid-template-columns: minmax(0,1.3fr) minmax(0,1fr);
  margin-top: 28px;
  padding-top: 24px;
  border-top: 1px solid var(--border);
}
.columns .spread { margin-bottom: 12px; min-height: 33px; }
.columns section:first-child { padding-right: 36px; }
.columns section + section { border-left: 1px solid var(--border); padding-left: 36px; }
.columns section:only-child { grid-column: 1/-1; padding: 0; }
.overview .quiet, .columns a {
  min-height: 33px;
  border-radius: 7px;
  font-weight: 400;
  transition: background-color .14s, color .14s;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  font-size: 12px;
  color: var(--muted);
  text-decoration: none;
}
.overview .quiet svg, .columns a svg { width: 14px; }
.overview .columns .record {
  width: calc(100% + 16px);
  margin: 0 -8px;
  padding: 9px 8px;
}
.columns .record > svg {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 6px;
  background: var(--soft);
  color: var(--muted);
  border-radius: 50%;
}
.columns .record > svg.returned {
  background: color-mix(in srgb,var(--return-color) 10%, transparent);
  color: var(--return-color);
}
@media (max-width:1150px) {
  .tiles { grid-template-columns: 1fr 1fr; }
  .overview .tiles button { min-height: 40px; }
}
@media (max-width:1050px) {
  .columns { grid-template-columns: minmax(0,1fr); }
  .columns section:first-child { padding: 0; }
  .columns section + section { padding: 25px 0; border: 0; }
}
@media (max-width:620px) {
  .overview .tiles button { font-size: 12px; padding: 8px; gap: 6px; }
  .tiles svg:last-child { display: none; }
  .counts { grid-template-columns: 1fr 1fr; gap: 14px; margin: 14px 0; padding-bottom: 10px; }
  .counts strong { font-size: 24px; }
}
</style>
