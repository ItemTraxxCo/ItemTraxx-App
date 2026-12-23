<template>
  <Dialog :title="log.item?.name||'Transaction'" @close="$emit('close')">
    <p>{{ log.item?.barcode }}</p>
    <dl class="facts">
      <dt>Action</dt>
      <dd>{{ formatActionLabel(log.action_type) }}</dd>
      <dt>Borrower</dt>
      <dd>{{ log.borrower?.username || "—" }}</dd>
      <dt>Borrower ID</dt>
      <dd>{{ log.borrower?.borrower_id || "—" }}</dd>
      <dt>Time</dt>
      <dd>{{ new Date(log.action_time).toLocaleString() }}</dd>
      <template v-if="!isIndividualAccount">
        <dt>Tenant Account</dt>
        <dd>{{ log.tenant_account?.auth_email || "—" }}</dd>
      </template>
    </dl>
    <RouterLink class="record"
      :to="{path:managerPath('/items'),query:overview?{detail:log.item_id,origin:'home'}:{focus:log.item_id}}">Open in Items ↗</RouterLink>
    <RouterLink v-if="overview" class="record"
      :to="{path:managerPath('/logs'),query:{focus:log.id,origin:'home'}}">Open in Item logs ↗</RouterLink>
    <RouterLink v-else-if="log.checked_out_by" class="record"
      :to="{path:managerPath('/borrowers'),query:{focus:log.checked_out_by}}">Open in Borrowers ↗</RouterLink>
    <div
      class="mgr-actions"><RouterLink class="button-link" :to="{path:managerPath('/items'),query:{edit:log.item_id}}">Edit item</RouterLink><button @click="$emit('close')">Close</button></div>
  </Dialog>
</template>
<script setup lang="ts">
import Dialog from "./Dialog.vue";
import type { ItemLog } from "../../services/itemService";
import { formatActionLabel } from "../../utils/actionLabel";
import { useManagerContext } from "../../composables/useManagerContext";
defineProps<{ log: ItemLog; overview?: boolean }>();
defineEmits(["close"]);
const { managerPath, isIndividualAccount } = useManagerContext();
</script>
