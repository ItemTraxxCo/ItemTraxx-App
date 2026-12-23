<script setup lang="ts">
defineProps<{ label: string; rows: number; columns: number }>();
</script>

<template>
  <tbody aria-busy="true">
    <tr v-for="row in rows" :key="row">
      <td v-for="column in columns" :key="column">
        <span v-if="row === 1 && column === 1" role="status" class="visually-hidden" :aria-label="label">{{ label }}</span>
        <span class="mgr-bone" aria-hidden="true" :style="{ width: (6 + (row + column * 3) % 7) + 'ch' }" />
      </td>
    </tr>
  </tbody>
</template>
