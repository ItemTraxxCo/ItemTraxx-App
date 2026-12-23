<template>
  <Dialog v-if="route?.query?.export === '1'" :title="'Export ' + label" @close="close">
    <p v-if="loading">Loading records…</p>
    <p v-else-if="error" role="alert">Couldn’t load records. Close and retry from the page.</p>
    <template v-else>
      <p>Export the current selection as a spreadsheet or a printable document.</p>
      <div class="admin-actions">
        <button @click="emit('csv'); close()">Export CSV</button>
        <button @click="emit('pdf'); close()">Export PDF</button>
      </div>
    </template>
  </Dialog>
</template>
<script setup lang="ts">
import { useRoute, useRouter } from "vue-router";
import Dialog from "./Dialog.vue";

defineProps<{ label: string; loading: boolean; error: string }>();
const emit = defineEmits(["csv", "pdf"]);
const route = useRoute();
const router = useRouter();
function close() {
  const query = { ...route.query };
  delete query.export;
  void router.replace({ query });
}
</script>
