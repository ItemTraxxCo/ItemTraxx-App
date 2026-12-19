<script setup lang="ts">
import { ref } from "vue";
import { RouterLink } from "vue-router";
import { landingUseCases, scanFormatGroups } from "../content/landingUseCases";

const selected = ref(0);
const formatCount = scanFormatGroups.reduce((total, group) => total + group.codes.length, 0);
</script>

<template>
  <section id="use-cases" class="use-cases" aria-labelledby="use-cases-title">
    <div class="use-cases-inner">
      <header>
        <strong>Use cases</strong>
        <h2 id="use-cases-title">What do you lend out?</h2>
      </header>
      <div class="trail-picker" role="group" aria-label="Choose an item">
        <button
          v-for="(example, index) in landingUseCases"
          :key="example.label"
          type="button"
          :aria-pressed="selected === index"
          :aria-controls="`item-trail-${index}`"
          @click="selected = index"
        >
          {{ example.label }}
        </button>
      </div>
      <div class="trail-examples" aria-live="polite">
        <article
          v-for="(example, index) in landingUseCases"
          :id="`item-trail-${index}`"
          :key="example.label"
          class="trail"
          :inert="selected !== index"
          :aria-hidden="selected !== index"
        >
          <div class="trail-text">
            <strong>{{ example.audience }}</strong>
            <h3>{{ example.heading }}</h3>
            <p>
              {{ example.description }}
              <template v-if="'link' in example"><RouterLink :to="example.link.to">{{ example.link.label }}</RouterLink>.</template>
            </p>
          </div>
          <div v-if="'code' in example" class="trail-history">
            <div class="trail-item">
              <strong>{{ example.item }}</strong>
              <span>
                <svg viewBox="0 0 112 22" aria-hidden="true">
                  <path d="M0 11H112" stroke="currentColor" stroke-width="22" :stroke-dasharray="example.bars" />
                </svg>
                {{ example.code }}
              </span>
            </div>
            <ol aria-label="Sample item history">
              <li><span>{{ example.times[0] }}</span>Checked out to {{ example.previous }}</li>
              <li><span>{{ example.times[1] }}</span>Returned</li>
              <li><span>{{ example.times[2] }}</span>Checked out to {{ example.holder }}</li>
            </ol>
          </div>
          <div v-else class="trail-formats">
            <div class="trail-item">
              <strong>{{ formatCount }} supported scan formats</strong>
            </div>
            <dl>
              <div v-for="group in scanFormatGroups" :key="group.type">
                <dt>{{ group.type }}</dt>
                <dd>
                  <span v-for="(code, i) in group.codes" :key="code">{{ code }}{{ i < group.codes.length - 1 ? ', ' : '' }}</span>
                </dd>
              </div>
            </dl>
            <p>Camera scanning support varies by device and browser.</p>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.use-cases {
  padding-block: clamp(62px, 6.7vw, 106px);
  border-block: 1px solid #eceeef;
  scroll-margin-top: 82px;
  font-size: 1.125rem;
}

.use-cases-inner {
  width: min(1240px, 100% - clamp(48px, 10vw, 150px));
  margin-inline: auto;
}

header { text-align: center; }
strong { font-weight: 620; letter-spacing: -.015em; }
h2 {
  margin: 17px 0 0;
  font-size: var(--section-heading-size);
  font-weight: 450;
  letter-spacing: -.03em;
  line-height: 1.08;
  text-wrap: balance;
}

.trail-picker {
  --button-radius: 44px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin: clamp(24px, 4.1vw - 12px, 48px) 0 clamp(48px, 6vw, 84px);
}

.trail-picker button {
  padding: 10px clamp(9px, 7vw - 41px, 25px);
  border: 1px solid var(--line);
  background: transparent;
  font: inherit;
  font-weight: 500;
  transition: color .14s, background-color .14s, border-color .14s;
}
.trail-picker button:hover:not(:disabled) {
  border-color: var(--ink);
  background: transparent;
  transform: none;
}
.trail-picker button[aria-pressed="true"],
.trail-picker button[aria-pressed="true"]:hover {
  background: var(--ink);
  color: white;
}
.trail-picker button:focus-visible { outline: 3px solid var(--blue); outline-offset: 4px; }

/* Overlap the examples so the tallest one sets the height, even during rapid switches. */
.trail-examples { display: grid; }
.trail {
  grid-area: 1 / 1;
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: start;
  gap: clamp(36px, 7vw, 100px);
  transition: opacity .16s ease-out;
}
.trail[aria-hidden="true"] { opacity: 0; transition-duration: .1s; }
.trail-text h3 {
  margin: 18px 0 25px;
  font-size: clamp(1.6875rem, 3.4vw, 2.5rem);
  font-weight: 520;
  letter-spacing: -.025em;
  line-height: 1.12;
  text-wrap: balance;
}
.trail p { margin: 0; color: var(--muted); line-height: 1.65; text-wrap: pretty; }
.trail-text a { color: var(--ink); text-decoration: underline; text-underline-offset: .15em; }

.trail-item, .trail-item span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.trail-item { padding-bottom: 18px; }
.trail-item svg { width: clamp(64px, 7vw, 95px); height: 1.25em; }
ol, dl { margin: 0; padding: 0; list-style: none; border-bottom: 1px solid var(--line); }
li, dl > div {
  display: grid;
  grid-template-columns: minmax(7.1em, 28%) 1fr;
  padding-block: 18px;
  border-top: 1px solid var(--line);
  gap: 10px;
}
li span, dt { color: var(--muted); font-variant-numeric: tabular-nums; }
dl > div { grid-template-columns: 9.5em 1fr; padding-block: 14px; }
dd { display: flex; flex-wrap: wrap; column-gap: .25em; margin: 0; }
dd span { white-space: nowrap; }
.trail-formats p { margin-top: 16px; line-height: 1.58; }

@media (max-width: 1000px) {
  .use-cases-inner { width: calc(100% - 72px); }
  .trail { grid-template-columns: .92fr 1.08fr; gap: 32px; }
  li { padding-block: 15px; }
  .trail-picker { margin-bottom: 44px; }
}
@media (min-width: 721px) and (max-width: 920px), (max-width: 510px) {
  dl > div { grid-template-columns: 1fr; gap: 4px; padding-block: 10px; }
}
@media (max-width: 720px) {
  .use-cases { padding-block: 44px 52px; }
  .use-cases-inner { width: min(620px, 100% - 44px); }
  h2 { margin-top: 13px; }
  .trail-picker { display: grid; grid-template-columns: repeat(12, 1fr); margin: 30px 0 36px; gap: 8px; }
  .trail-picker button { grid-column: span 3; padding-inline: 2px; }
  .trail-picker button:nth-child(n+5) { grid-column: span 4; }
  .trail-examples { grid-template-rows: auto auto; row-gap: 32px; }
  .trail { grid-row: 1 / 3; grid-template-columns: 1fr; grid-template-rows: subgrid; }
  .trail-text h3 { margin-block: 12px 16px; }
  li { padding-block: 14px; }
}
@media (max-width: 700px) {
  .use-cases { font-size: 1rem; }
  .trail-text h3 { font-size: clamp(1.5625rem, 7vw, 1.875rem); }
  .trail-text p { line-height: 1.6; }
}
@media (max-width: 510px) {
  li { grid-template-columns: 6.8em 1fr; }
}
@media (max-width: 440px) {
  .trail-picker button { grid-column: span 4; }
  .trail-picker button:nth-child(n+4) { grid-column: span 6; }
}
@media (max-width: 370px) {
  li { grid-template-columns: 1fr; gap: 2px; }
  .trail-item svg { width: 50px; }
}
@media (prefers-reduced-motion: reduce) {
  .trail, .trail-picker button { transition: none; }
}
@media (prefers-contrast: more) {
  .use-cases { --muted: #262c32; }
}
</style>
