<template>
  <div data-session-replay-mask>
    <h3>{{ item ? "Checkout and return history" : "Recent transactions" }}</h3>
    <SkeletonLoader v-if="loading" variant="table" :rows="3" :columns="2" />
    <button v-else-if="failed" @click="load">Retry history</button>
    <p v-else-if="!logs.length" class="muted">No transactions yet.</p>
    <details v-for="log in logs" :key="log.id" name="recent-transactions">
      <summary
        class="record"><span>{{ item ? log.borrower?.username : log.item?.name }}<small>{{ formatActionLabel(log.action_type) }} {{!isIndividualAccount&&log.tenant_account?.auth_email?'· '+log.tenant_account.auth_email:''}}</small></span><time>{{ new Date(log.action_time).toLocaleDateString() }}</time> ›</summary>
      <RouterLink v-if="!item" class="record"
        :to="{path:managerPath('/items'),query:{focus:log.item_id}}">Open in Items ↗</RouterLink>
      <RouterLink class="record"
        :to="{path:managerPath('/logs'),query:{focus:log.id}}">Open in Item logs ↗</RouterLink>
    </details>
    <RouterLink v-if="!summary" class="record"
      :to="{path:managerPath('/logs'),query:item?{item}:{borrower}}">Open in Item logs ↗</RouterLink>
    <RouterLink v-if="current" class="record"
      :to="{path:managerPath('/borrowers'),query:{focus:current}}">Open in Borrowers ↗</RouterLink>
  </div>
</template>
<script setup lang="ts">
import { ref, watch } from "vue";
import { useManagerContext } from "../../composables/useManagerContext";
import { fetchItemLogs, type ItemLog } from "../../services/itemService";
import { formatActionLabel } from "../../utils/actionLabel";
import SkeletonLoader from "../SkeletonLoader.vue";
const props = defineProps<{ item?: string; borrower?: string; current?: string | null; summary?: boolean }>();
const { managerPath, isIndividualAccount } = useManagerContext();
const logs = ref<ItemLog[]>([]), loading = ref(true), failed = ref(false);
let version = 0;
async function load() {
  const n = ++version;
  loading.value = true;
  failed.value = false;
  try {
    const rows = await fetchItemLogs({
      item: props.item,
      borrower: props.borrower,
      limit: props.item ? 4 : 5,
    });
    if (version === n) logs.value = rows;
  } catch {
    if (version === n) failed.value = true;
  } finally {
    if (version === n) loading.value = false;
  }
}
watch(() => [props.item, props.borrower], load, { immediate: true });
</script>
