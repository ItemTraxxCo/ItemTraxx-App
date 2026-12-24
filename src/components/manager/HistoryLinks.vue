<template>
  <dl v-if="showLastBorrower && logs[0]?.borrower?.username" class="facts">
    <dt>Last borrower</dt><dd>{{ logs[0].borrower.username }}</dd>
  </dl>
  <div class="record-history" data-session-replay-mask>
    <h3>{{ item ? "Checkout and return history" : "Recent transactions" }}</h3>
    <div v-if="loading" role="status" aria-label="Loading recent transactions">
      <div v-for="n in limit" :key="n" class="history-loading" aria-hidden="true">
        <span class="mgr-bone" /><span class="mgr-bone" />
      </div>
    </div>
    <button v-else-if="failed" @click="load">Retry history</button>
    <p v-else-if="!logs.length" class="muted">No transactions yet.</p>
    <details :class="{'item-event':item}" v-for="log in logs" :key="log.id" name="recent-transactions">
      <summary
        class="record"><Glyph v-if="item" :name="log.action_type==='checkout'?'out':'in'"/><span>{{ item ? log.borrower?.username : log.item?.name }}<small>{{ log.action_type==='checkout' ? 'Checked out' : log.action_type==='return' ? 'Returned' : formatActionLabel(log.action_type) }} {{!isIndividualAccount&&log.tenant_account?.auth_email?'· '+log.tenant_account.auth_email:''}}</small></span><time>{{ activityTime(log.action_time) }}</time><Glyph v-if="!item" name="right"/></summary>
      <RouterLink v-if="!item" class="record"
        :to="{path:managerPath('/items'),query:{focus:log.item_id}}">Open in Items<Glyph class="record-arrow" name="out"/></RouterLink>
      <RouterLink class="record"
        :to="{path:managerPath('/logs'),query:{focus:log.id}}">Open in Item logs<Glyph class="record-arrow" name="out"/></RouterLink>
    </details>
    <RouterLink v-if="!summary" class="record"
      :to="{path:managerPath('/logs'),query:item?{item}:{borrower}}">Open in Item logs<Glyph class="record-arrow" name="out"/></RouterLink>
    <RouterLink v-if="current" class="record"
      :to="{path:managerPath('/borrowers'),query:{focus:current}}">Open in Borrowers<Glyph class="record-arrow" name="out"/></RouterLink>
  </div>
</template>
<script setup lang="ts">
import Glyph from "./Glyph.vue";
import { activityTime } from "./activityTime";
import { ref, watch } from "vue";
import { useManagerContext } from "../../composables/useManagerContext";
import { fetchItemLogs, type ItemLog } from "../../services/itemService";
import { formatActionLabel } from "../../utils/actionLabel";

const props = defineProps<{ item?: string; borrower?: string; current?: string | null; summary?: boolean; showLastBorrower?: boolean }>();
const { managerPath, isIndividualAccount } = useManagerContext();
const logs = ref<ItemLog[]>([]), loading = ref(true), failed = ref(false);
const limit = 4;
let version = 0;
async function load() {
  const n = ++version;
  loading.value = true;
  failed.value = false;
  try {
    const rows = await fetchItemLogs({
      item: props.item,
      borrower: props.borrower,
      limit,
    });
    if (version === n) logs.value = rows.slice(0, limit);
  } catch {
    if (version === n) failed.value = true;
  } finally {
    if (version === n) loading.value = false;
  }
}
watch(() => [props.item, props.borrower], load, { immediate: true });
</script>
