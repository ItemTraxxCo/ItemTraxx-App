<script setup lang="ts">
defineProps<{ split?: boolean; directory?: boolean }>();
</script>

<template>
  <div
    v-if="split"
    class="sa-loading split"
    :class="{ directory }"
    aria-busy="true"
    role="status"
    aria-label="Loading"
  >
    <section v-for="count in [8, 5]" :key="count">
      <i class="bone" style="width: 48%; height: 22px" /><br /><br />
      <div v-for="i in count" :key="i" style="height: 69px; padding-top: 13px">
        <i class="bone" :style="{ width: 62 - ((i - 1) % 3) * 8 + '%' }" /><br />
        <i class="bone" style="width: 34%; height: 9px" />
      </div>
    </section>
  </div>
  <div v-else class="sa-loading" role="status" aria-label="Loading" aria-busy="true">
    <i class="bone" style="width: 180px; height: 23px" /><br /><br />
    <div v-for="i in 8" :key="i" class="row" style="height: 55px">
      <i class="bone" :style="{ width: 25 + ((i - 1) % 3) * 6 + '%' }" />
      <i class="bone push" style="width: 18%" /><i class="bone push" style="width: 12%" />
    </div>
  </div>
</template>
