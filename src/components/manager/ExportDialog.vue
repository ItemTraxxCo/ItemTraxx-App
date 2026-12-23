<template>
  <Dialog v-if="route?.query?.export === '1'" title="Export" class="export-picker" @close="close">
    <label>Records
      <select :value="route.path" @change="choose">
        <option v-for="link in records" :key="link.icon" :value="link.to">
          {{ link.icon === 'status' ? 'Status history' : link.label }}
        </option>
      </select>
    </label>
    <div>File format</div>
    <div class="formats" role="group" aria-label="File format" :class="{pdf:format==='pdf'}">
      <button v-for="type in formats" :key="type" :aria-pressed="format===type" @click="format=type">{{ type.toUpperCase() }}</button>
    </div>
    <div class="spread">
      <small v-if="error" role="alert">Couldn’t load records. Close and retry.</small>
      <small v-else-if="loading" role="status">Loading records…</small>
      <small v-else>{{ count }} {{ count===1?'record':'records' }}</small>
      <button class="button-primary" style="display:inline-flex;align-items:center;gap:9px" :disabled="loading||!!error||!count" @click="emit(format); close()"><Glyph name="export"/>Export</button>
    </div>
  </Dialog>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import Dialog from "./Dialog.vue";
import Glyph from "./Glyph.vue";
import { useLayout } from "./layout";

defineProps<{ count: number; loading: boolean; error: string }>();
const emit = defineEmits(["csv", "pdf"]);
const route = useRoute();
const router = useRouter();
const layout = useLayout();
const records = computed(() => layout?.links.value.filter(l => ["box","people","log","status"].includes(l.icon)) ?? []);
const formats = ["csv","pdf"] as const;
const format = ref<typeof formats[number]>(route?.query?.format === "pdf" ? "pdf" : "csv");
function choose(event: Event) {
  const path = (event.target as HTMLSelectElement).value;
  void router.replace({path, query:{export:"1", format:format.value, fromOverview:route.query.fromOverview}});
}
function close() {
  if (route.query.fromOverview === "1") {
    void router.replace(layout.links.value.find(l => l.icon === "home")!.to);
    return;
  }
  const query = { ...route.query };
  delete query.export;
  delete query.format;
  void router.replace({ query, hash:route.hash });
}
</script>
<style scoped>
.manager .export-picker { width: min(430px,94vw); font-weight: 500; }
.export-picker label { display:grid; gap:8px; margin:18px 0; }
.formats { display:grid; grid-template-columns:1fr 1fr; position:relative; background:var(--border); padding:3px; border-radius:9px; margin:8px 0 20px; }
.formats::before { content:""; position:absolute; inset:3px auto 3px 3px; width:calc(50% - 3px); background:var(--surface); box-shadow:0 1px 3px #0002; border-radius:7px; }
@media(prefers-reduced-motion:no-preference){.formats::before { transition:transform 180ms ease; }}
.formats.pdf::before { transform:translateX(100%); }
.manager .formats button { position:relative; background:transparent; box-shadow:none; border:none; height:32px; }
.formats button[aria-pressed=false],small { color:var(--muted); }
</style>
