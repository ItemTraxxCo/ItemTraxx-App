<template>
  <dialog ref="el" :aria-label="title" data-session-replay-mask @click.self="outside"
    @cancel.prevent="emit('close')">
    <div class="spread">
      <slot name="heading"><h2>{{ title }}</h2></slot>
      <button type="button" class="quiet" aria-label="Close" @click="emit('close')"><Glyph name="close"/></button>
    </div>
    <slot />
  </dialog>
</template>
<script setup lang="ts">
import { onMounted, ref } from "vue";
import Glyph from "./Glyph.vue";
defineProps<{ title: string }>();
const emit = defineEmits(["close"]);
const el = ref<HTMLDialogElement>();
onMounted(() => el.value?.showModal());
function outside(e: MouseEvent) {
  const r = el.value!.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) emit("close");
}
</script>
