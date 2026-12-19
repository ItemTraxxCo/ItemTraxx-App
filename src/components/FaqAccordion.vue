<script setup lang="ts">
import { ref } from "vue";
import FaqLink, { type FaqLinkProps } from "./FaqLink.vue";

export type FaqQuestion = {
  id: string;
  question: string;
  answer: string;
  links?: FaqLinkProps[];
};

defineProps<{ questions: FaqQuestion[] }>();

const expanded = ref(new Set<string>());

function toggle(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id);
  else expanded.value.add(id);
}
</script>

<template>
  <div class="faq-accordion">
    <article v-for="item in questions" :key="item.id">
      <h3>
        <button
          type="button"
          :aria-expanded="expanded.has(item.id)"
          :aria-controls="`faq-answer-${item.id}`"
          @click="toggle(item.id)"
        >
          {{ item.question }}
          <span aria-hidden="true"></span>
        </button>
      </h3>
      <div
        :id="`faq-answer-${item.id}`"
        class="answer"
        :aria-hidden="!expanded.has(item.id)"
        :inert="!expanded.has(item.id)"
      >
        <div>
          <p>{{ item.answer }}</p>
          <div v-if="item.links?.length" class="resources">
            <FaqLink v-for="link in item.links" :key="link.href" v-bind="link" />
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.faq-accordion { --button-radius: 0; border-bottom: 1px solid var(--line); }
article { border-top: 1px solid var(--line); }
h3 { margin: 0; font-size: inherit; font-weight: 620; letter-spacing: -.015em; }
button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 4px 16px 0;
  min-height: 72px;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  letter-spacing: inherit;
  line-height: 1.4;
  scroll-margin-top: 92px;
  touch-action: manipulation;
  transition: none;
}
button:hover:not(:disabled) { transform: none; background: none; }
button:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
button:hover span { color: var(--blue); }
button span { flex: 0 0 20px; display: grid; place-items: center; height: 20px; }
button span::before, button span::after {
  content: "";
  grid-area: 1 / 1;
  width: 17px;
  height: 1.6px;
  background: currentColor;
}
button[aria-expanded="false"] span::after { transform: rotate(90deg); }
.answer { display: grid; grid-template-rows: 1fr; }
.answer[aria-hidden="true"] { grid-template-rows: 0fr; opacity: 0; }
.answer > div { min-height: 0; overflow: clip; overflow-clip-margin: 6px; }
p { max-width: 60ch; margin: 0 32px 0 0; color: var(--muted); line-height: 1.65; text-wrap: pretty; }
p:last-child { margin-bottom: 24px; }
.resources { display: flex; flex-wrap: wrap; gap: 0 22px; margin-block: 8px 18px; }

@media (min-width: 721px) and (max-width: 960px) {
  button { min-height: 66px; }
  p { margin-right: 12px; }
}
@media (max-width: 720px) {
  button { min-height: 62px; gap: 12px; }
  p { margin-right: 15px; }
}
@media (max-width: 700px) {
  p { line-height: 1.6; }
}
@media (prefers-reduced-motion: no-preference) {
  button span::after { transition: transform .24s cubic-bezier(.22,.7,.3,1); }
  .answer { transition: grid-template-rows .27s cubic-bezier(.22,.7,.3,1), opacity .18s ease; }
}
</style>
