<script setup lang="ts">
withDefaults(defineProps<{ columns: number; rows?: number; label?: string }>(), {
  rows: 8,
  label: "Loading records",
});
</script>

<template>
  <tbody class="sa-loading" aria-busy="true" :aria-label="label">
    <tr v-for="row in rows" :key="row" aria-hidden="true">
      <td v-for="column in columns" :key="column">
        <i class="bone" :style="{width: 56 + (row * 13 + column * 7) % 35 + '%'}" />
      </td>
    </tr>
  </tbody>
</template>
