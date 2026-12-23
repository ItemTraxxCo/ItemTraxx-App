<template>
  <div v-if="loading && tableHeaders" aria-hidden="true" class="loading-head" :style="{gridTemplateColumns: columnWidths?.map(w => w + '%').join(' ')}">
    <span v-for="(heading,index) in tableHeaders" :key="index">{{ heading }}</span>
  </div>
  <Skeleton
    :name="name"
    :loading="loading"
    :aria-busy="loading"
    :animate="effectiveAnimate"
    :stagger="effectiveAnimate === 'solid' ? false : 35"
    :transition="reducedMotion || tableHeaders ? false : 220"
    :initial-bones="tableLayout"
    :color="color"
    :dark-color="darkColor"
    :class="theme === 'dark' ? 'boneyard-skeleton dark' : 'boneyard-skeleton'"
    :role="loading ? 'status' : undefined"
    :aria-live="loading ? 'polite' : undefined"
    :aria-label="loading ? label : undefined"
  >
    <!-- Reserve the unscaled row height so browser zoom is applied only once. -->
    <div v-if="loading && tableLayout" :style="{ height: tableLayout.height + 'px' }" aria-hidden="true" />
    <slot v-else />

    <template #fixture>
      <slot name="fixture" />
    </template>

    <template #fallback>
      <SkeletonLoader
        :variant="variant"
        :rows="rows"
        :columns="columns"
        :action-column="actionColumn"
        :label="label"
      />
    </template>
  </Skeleton>
</template>

<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from "vue";
import { computed } from "vue";
import Skeleton from "boneyard-js/vue";
import type { SkeletonResult } from "boneyard-js";
import SkeletonLoader from "./SkeletonLoader.vue";

type SkeletonVariant = "lines" | "table" | "card";
type AnimationStyle = "pulse" | "shimmer" | "solid";

const props = withDefaults(
  defineProps<{
    loading: boolean;
    name: string;
    variant?: SkeletonVariant;
    rows?: number;
    columns?: number;
    actionColumn?: boolean;
    tableHeaders?: string[];
    columnWidths?: number[];
    label?: string;
    animate?: AnimationStyle;
    color?: string;
    darkColor?: string;
  }>(),
  {
    variant: "lines",
    rows: 3,
    columns: 4,
    actionColumn: false,
    label: "Loading content",
    animate: "shimmer",
    color: "#e9e9e3",
    darkColor: "#282824",
  }
);

// Directory column counts depend on account type and bulk selection. The old
// workspace snapshots include entire cell backgrounds and an extra tenant column.
const tableLayout = computed<SkeletonResult | undefined>(() => {
  if (!props.tableHeaders) return undefined;
  const { name, rows, columns } = props;
  const rowHeight = 49;
  const widths = props.columnWidths ?? Array<number>(columns).fill(100 / columns);
  let left = 0;
  const offsets = widths.map(width => {
    const start = left;
    left += width;
    return start;
  });
  return {
    name, viewportWidth: 100, width: 100, height: rows * rowHeight,
    bones: Array.from({ length: rows * columns }, (_, index) => {
      const row = Math.floor(index / columns), column = index % columns;
      return {
        x: offsets[column]! + 1,
        y: row * rowHeight + 19,
        w: Math.min(widths[column]! * .7, 6 + ((row + column * 2) % 5) * 1.25),
        h: 11,
        r: 4,
      };
    }),
  };
});

const theme = ref<"light" | "dark">(
  document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"
);
const reducedMotion = ref(false);
const effectiveAnimate = computed<AnimationStyle>(() =>
  reducedMotion.value ? "solid" : props.animate
);
let themeObserver: MutationObserver | null = null;
let motionQuery: MediaQueryList | null = null;
let motionChangeHandler: ((event: MediaQueryListEvent) => void) | null = null;

onMounted(() => {
  themeObserver = new MutationObserver(() => {
    theme.value = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  if (typeof window.matchMedia !== "function") return;
  motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.value = motionQuery.matches;
  motionChangeHandler = (event) => {
    reducedMotion.value = event.matches;
  };
  motionQuery.addEventListener("change", motionChangeHandler);
});

onScopeDispose(() => {
  themeObserver?.disconnect();
  if (motionQuery && motionChangeHandler) {
    motionQuery.removeEventListener("change", motionChangeHandler);
  }
});
</script>

<style scoped>
.loading-head {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0,1fr);
  align-items:center;
  /* The header and rows are siblings in the page grid. */
  margin-bottom: calc(-1 * var(--list-gap, 0px));
  min-height:40px;
  font-size:12px;
  font-weight:500;
  color:var(--muted);
  border-bottom:1px solid var(--border);
}
.loading-head span { padding-inline:8px; overflow-wrap:anywhere; }
.loading-head + .boneyard-skeleton {
  background: repeating-linear-gradient(transparent 0 48px, var(--border) 48px 49px);
}
</style>
