<template>
  <div class="bones" aria-hidden="true">
    <div ref="fixture" class="fixture"><slot /></div>
    <i v-for="(bone, index) in bones" :key="index" :style="bone"></i>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { normalizeBone, snapshotBones } from "boneyard-js";

const fixture = ref<HTMLElement>();
const bones = ref<Array<{ left: string; top: string; width: string }>>([]);
const measure = () => {
  if (!fixture.value) return;
  bones.value = snapshotBones(fixture.value, "checkout").bones.map(normalizeBone)
    .filter((bone) => !bone.c)
    .map(({ x, y, w, h }) => ({
      left: x + "%", top: y + (h - 10) / 2 + "px", width: w + "%",
    }));
};
const observer = new ResizeObserver(measure);
onMounted(() => {
  measure();
  observer.observe(fixture.value!);
});
onUnmounted(() => observer.disconnect());
</script>

<style scoped>
.bones { position: relative; }
.fixture { opacity: 0; pointer-events: none; }
.bones i {
  position: absolute;
  height: 10px;
  border-radius: 4px;
  background: linear-gradient(100deg, transparent 30%, var(--surface) 50%, transparent 70%) var(--surface-3);
  background-size: 300% 100%;
}
@media (prefers-reduced-motion: no-preference) {
  .bones i { animation: glint 1.1s ease-out infinite; }
}
@keyframes glint { from { background-position: 100% 0; } to { background-position: 0 0; } }
</style>
