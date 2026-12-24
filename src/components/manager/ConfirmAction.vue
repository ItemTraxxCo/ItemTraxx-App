<template>
  <Dialog v-if="pending" :title="pending.title" @close="finish(false)">
    <p>{{ pending.message }}</p>
    <div class="mgr-actions">
      <button type="button" autofocus @click="finish(false)">Cancel <kbd>Esc</kbd></button>
      <button type="button" class="button-primary" @click="finish(true)">{{ pending.action }}</button>
    </div>
  </Dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, shallowRef } from "vue";
import Dialog from "./Dialog.vue";

const pending = shallowRef<{
  action: string;
  title: string;
  message: string;
  resolve: (result: boolean) => void;
}>();

function finish(result: boolean) {
  pending.value?.resolve(result);
  pending.value = undefined;
}

function ask(action: string, message: string) {
  if (pending.value) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    pending.value = { action, title: action + "?", message, resolve };
  });
}

onBeforeUnmount(() => finish(false));
defineExpose({ ask });
</script>
