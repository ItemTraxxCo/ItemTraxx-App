<template>
  <main class="page overview">
    <div class="spread">
      <h1>{{ isIndividualAccount ? "My Inventory" : "Workspace Overview" }}</h1>
      <RouterLink v-if="isIndividualAccount" class="button-link" to="/checkout">Back to checkout</RouterLink>
    </div>
    <div class="counts">
      <RouterLink v-for="s in stats" :key="s.label" :to="managerPath(s.path)">
   <strong>{{ loading ? "…" : itemsFailed && s.path.startsWith("/items") ? "—" : s.count ?? "—" }}</strong>{{ s.label }}</RouterLink>
    </div>
    <div
      class="spread"><h2>Quick access</h2><button class="quiet" @click="editing=true"><Glyph name="settings"/> Edit</button></div>
    <div class="tiles">
      <button v-for="s in selected" :key="s.id"
        @click="s.to?router.push(s.to):exporting=true"><Glyph :name="s.icon"/>{{ s.label }}<Glyph name="right"/></button>
    </div>
    <div v-if="failed"
      role="alert">Some inventory data couldn’t load. <button @click="load">Retry</button></div>
    <div class="columns" data-session-replay-mask>
      <section>
        <div class="spread">
          <h2>Recent activity</h2>
          <RouterLink :to="managerPath('/logs')">View log ↗</RouterLink>
        </div>
        <SkeletonLoader v-if="loading" variant="table" :rows="6" :columns="2" />
        <button v-for="log in logs" :key="log.id" class="record" @click="active=log">
          <Glyph :name="log.action_type==='checkout'?'out':'in'" />
          <span>{{ log.item?.name || "Archived item" }}<small>{{ formatActionLabel(log.action_type) }} · {{ log.borrower?.username || "—" }}</small></span>
          <time>{{ when(log.action_time) }}</time>
        </button>
        <p v-if="!loading&&!logs.length&&!failed">No transactions yet.</p>
      </section>
      <section v-if="flags?.enable_status_tracking!==false">
        <div class="spread">
          <h2>Needs attention</h2>
          <RouterLink aria-label="Item status" :to="managerPath('/item-status')">↗</RouterLink>
        </div>
        <SkeletonLoader v-if="loading" variant="table" :rows="4" :columns="2" />
        <button v-for="x in flagged.slice(0,6)" :key="x.id" class="record" @click="attention=x">
     <span>{{ x.name }}</span><small :class="x.status">{{ formatItemStatus(x.status) }}</small>
    </button>
        <p v-if="!loading&&!flagged.length&&!failed">No flagged items.</p>
      </section>
    </div>
    <Transaction v-if="active" :log="active" overview @close="active=null" />
    <Dialog v-if="attention" :title="attention.name" @close="attention=null">
      <p>{{ attention.barcode }} · {{ formatItemStatus(attention.status) }}</p>
      <p>{{ attention.notes }}</p>
      <RouterLink class="record"
        :to="{path:managerPath('/item-status'),query:{detail:attention.id,origin:'home'}}">Open in Item status ↗</RouterLink>
      <RouterLink class="record"
        :to="{path:managerPath('/items'),query:{edit:attention.id,origin:'home'}}">Edit item</RouterLink>
    </Dialog>
    <Dialog v-if="editing" title="Quick access" @close="editing=false">
      <p>Select up to four shortcuts.</p>
      <button v-for="s in shortcuts" :key="s.id" class="record"
        :aria-pressed="layout.shortcuts.includes(s.id)"
        :disabled="selected.length>=4&&!layout.shortcuts.includes(s.id)" @click="toggle(s.id)">
    <Glyph :name="s.icon"/><span>{{ s.label }}</span><Glyph v-if="layout.shortcuts.includes(s.id)" name="check"/>
   </button>
    </Dialog>
    <Dialog v-if="exporting" title="Export" @close="exporting=false">
      <p>Choose records and export the filtered view.</p>
      <RouterLink v-for="s in links.filter(l=>['box','people','log','status'].includes(l.icon))" :key="s.icon"
        class="record"
        :to="s.to+'?export=1'">{{ s.icon === "status" ? "Status history" : s.label }} ↗</RouterLink>
    </Dialog>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useManagerContext } from "../../../composables/useManagerContext";
import { fetchItem, fetchItemLogs, type ItemLog, type ItemRecord } from "../../../services/itemService";
import { fetchWorkspaceSettings } from "../../../services/adminOpsService";
import { formatActionLabel } from "../../../utils/actionLabel";
import { formatItemStatus } from "../../../utils/itemStatus";
import { useLayout } from "../../../components/manager/layout";
import Glyph from "../../../components/manager/Glyph.vue";
import Dialog from "../../../components/manager/Dialog.vue";
import Transaction from "../../../components/manager/Transaction.vue";
import SkeletonLoader from "../../../components/SkeletonLoader.vue";
const { layout, shortcuts, save, flags, links } = useLayout();
const { managerPath, isIndividualAccount } = useManagerContext();
const router = useRouter();
const items = ref<ItemRecord[]>([]), logs = ref<ItemLog[]>([]), borrowers = ref<number>();
const itemsFailed = ref(false);
const loading = ref(true), failed = ref(false), editing = ref(false), exporting = ref(false);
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
function when(value: string) {
  const d = new Date(value);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString();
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
onMounted(load);
</script>
<style scoped>
.counts,
.tiles,
.columns {
  display: grid;
  grid-template-columns: repeat(4,1fr);
  gap: 12px;
}
.counts {
  margin: 32px 0 22px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--border);
}
.counts a {
  color: var(--muted);
  font-size: 13px;
  text-decoration: none;
}
.counts strong {
  display: block;
  color: var(--text);
  font-size: 28px;
  letter-spacing: -.04em;
}
.tiles {
  margin: 12px 0 34px;
}
.tiles button {
  display: flex;
  gap: 9px;
  align-items: center;
  min-height: 50px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  box-shadow: none;
}
.tiles button:hover {
  background: var(--soft);
}
.tiles svg:last-child {
  margin-left: auto;
  color: var(--muted);
}
.columns {
  grid-template-columns: 1.45fr 1fr;
  gap: 32px;
}
.columns .spread {
  margin-bottom: 12px;
}
.columns section + section {
  border-left: 1px solid var(--border);
  padding-left: 30px;
}
.columns a {
  font-size: 13px;
  color: var(--muted);
}
.record > svg {
  width: 30px;
  height: 30px;
  padding: 7px;
  background: var(--soft);
  border-radius: 50%;
}
.record small:before {
  content: "";
  display: inline-block;
  background: #b98c52;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-right: 6px;
}
.record span small:before {
  display: none;
}
.record small.lost:before {
  background: #bf5c57;
}
@media (max-width:1050px) {
  .tiles {
    grid-template-columns: 1fr 1fr;
  }
}
@media (max-width:750px) {
  .counts {
    grid-template-columns: 1fr 1fr;
  }
  .columns {
    grid-template-columns: 1fr;
  }
  .columns section + section {
    padding: 0;
    border: 0;
  }
}
</style>
