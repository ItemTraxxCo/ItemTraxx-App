<script setup lang="ts">
export type FaqLinkProps = { label: string; href: string; download?: string };

defineProps<FaqLinkProps>();
</script>

<template>
  <a :href="href" :download="download" :target="download ? undefined : '_blank'" rel="noopener">
    {{ label }}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path :d="download ? 'M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5' : 'M5 19 19 5M5 5h14v14'" />
    </svg>
  </a>
</template>

<style scoped>
a {
  display: inline-flex;
  align-items: center;
  gap: .44em;
  padding-block: .45em;
  color: var(--ink);
  font-weight: 540;
  text-decoration: underline 1px #9aa3a9;
  text-underline-offset: .22em;
}
a:hover { color: var(--blue); text-decoration-color: currentColor; }
a:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
svg {
  width: .94em;
  height: 1.12em;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
