<script setup lang="ts">
import { inject, type Ref } from "vue";
import { useRoute, RouterLink } from "vue-router";
import Glyph from "../manager/Glyph.vue";
import { groups, pathFor } from "./navigation";
defineProps<{ collapsed: boolean }>();
const inboxCount = inject<Ref<number | undefined>>("platformInboxCount");
const route = useRoute();
</script>
<template>
  <nav class="mgr-scroll sa-nav" aria-label="Super admin navigation">
    <template v-for="group in groups" :key="group.label">
      <small class="mgr-category" aria-hidden="true" v-if="!collapsed">{{ group.label }}</small>
      <RouterLink
        v-for="[key, label, icon] in group.items"
        :key="key"
        :to="pathFor(key)"
        class="mgr-row sa-item"
        :class="{ 'chosen active': route.name === 'super-admin-' + key }"
        :title="label"
        :aria-label="label"
      >
        <Glyph :name="icon" /><span>{{ label }}</span
        ><small v-if="key === 'review' && inboxCount != null">{{ inboxCount }}</small>
      </RouterLink>
    </template>
  </nav>
</template>
