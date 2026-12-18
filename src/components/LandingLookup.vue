<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import { sampleLaptop } from "../content/landingUseCases";

const items = [
  {
    item: "Sony a7 III camera",
    code: "CAM-A73",
    kind: "camera",
    holder: "Maya Chen",
    events: [
      ["Today, 9:20 AM", "Checked out to Maya Chen"],
      ["Mon, 4:15 PM", "Returned by Jordan Lee"],
      ["Mon, 8:30 AM", "Checked out to Jordan Lee"],
    ],
  },
  {
    item: "Cordless drill",
    code: "TLS-052",
    kind: "drill",
    holder: "",
    events: [
      ["Today, 1:15 PM", "Returned by Taylor James"],
      ["Today, 7:40 AM", "Checked out to Taylor James"],
      ["Mon, 3:20 PM", "Returned by Chris Patel"],
    ],
  },
  {
    ...sampleLaptop,
    kind: "laptop",
    holder: "Maya Chen",
    events: [
      ["Today, 9:15 AM", "Checked out to Maya Chen"],
      ["Mon, 5:00 PM", "Returned by Robin Diaz"],
      ["Mon, 9:40 AM", "Checked out to Robin Diaz"],
    ],
  },
] as const;

type SampleItem = (typeof items)[number];
const query = ref("");
const input = ref<HTMLInputElement | null>(null);
const selected = shallowRef<SampleItem | null>(null);
const back = ref<HTMLButtonElement | null>(null);
const results = computed(() => {
  const term = query.value.trim().toLowerCase();
  return items.filter(({ item, code, kind, holder }) =>
    [item, code, kind, holder].some((field) => field.toLowerCase().includes(term))
  );
});

async function search(text: string) {
  query.value = text;
  selected.value = null;
  if (text && window.matchMedia("(pointer: coarse)").matches) return;
  await nextTick();
  input.value?.focus({ preventScroll: true });
  input.value?.select();
}

async function showHistory(record: SampleItem) {
  selected.value = record;
  await nextTick();
  back.value?.focus({ preventScroll: true });
}

function openFirstResult(event: KeyboardEvent) {
  const first = results.value[0];
  if (event.isComposing || !first) return;
  // Prevent the same Enter press from activating the newly focused Back button.
  event.preventDefault();
  showHistory(first);
}

async function showResults() {
  const code = selected.value?.code;
  selected.value = null;
  await nextTick();
  document.getElementById(`sample-${code}`)?.focus({ preventScroll: true });
}
</script>

<template>
  <section class="lookup" aria-labelledby="what-title">
    <header>
      <h2 id="what-title">Keep every item in view.</h2>
      <p>Find an item, see who has it, and look back at every checkout and return.</p>
      <div class="examples">
        Try
        <button type="button" @click="search('camera')">camera</button>
        or
        <button type="button" @click="search('Maya Chen')">Maya Chen</button>.
      </div>
    </header>
    <div class="sample" role="group" aria-label="Try a sample inventory search">
      <div class="search">
        <svg class="stroke" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
        </svg>
        <input
          ref="input"
          v-model="query"
          type="search"
          class="ph-no-capture"
          aria-label="Search sample inventory by name, barcode or borrower"
          placeholder="Search items, barcodes or borrowers"
          autocomplete="off"
          spellcheck="false"
          @input="selected = null"
          @keydown.esc.prevent="search('')"
          @keydown.enter="openFirstResult"
        />
        <button v-if="query" class="clear" aria-label="Clear search" type="button" @click="search('')">
          <svg class="stroke" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <span role="status" class="announcement">
        {{ selected ? `History for ${selected.item}` : `${results.length} matching ${results.length === 1 ? "item" : "items"}` }}
      </span>
      <div v-if="selected" class="detail" @keydown.esc="showResults">
        <button ref="back" type="button" class="back" aria-label="Back to search results" @click="showResults">
          <svg class="stroke" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
          <strong>{{ selected.item }}</strong>
          <span>{{ selected.code }}</span>
        </button>
        <dl aria-label="Item history">
          <div v-for="[time, event] in selected.events" :key="time">
            <dt>{{ time }}</dt><dd>{{ event }}</dd>
          </div>
        </dl>
      </div>
      <ul v-else-if="results.length" aria-label="Sample items">
        <li v-for="record in results" :key="record.code">
          <button :id="`sample-${record.code}`" type="button" class="result" @click="showHistory(record)">
            <svg viewBox="0 0 36 36" class="stroke" aria-hidden="true">
              <g v-if="record.kind === 'camera'">
                <path d="M3 13a3 3 0 0 1 3-3h5l3-4h8l3 4h5a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z"/>
                <circle cx="18" cy="19" r="6.5"/><path d="M27 14h2"/>
              </g>
              <g v-else-if="record.kind === 'drill'">
                <path d="M4 8q0-2 2-2h15v12H6q-2 0-2-2ZM21 8l5 2v4l-5 2m5-4h7M8 18l-1 9h7l1-9m-8 9h10l2 4H5l2-4M8 10h4m-4 4h4"/>
              </g>
              <g v-else>
                <rect x="6" y="7" width="24" height="18" rx="2"/>
                <path d="M2 25h32q0 4-4 4H6q-4 0-4-4m13 0h6"/>
              </g>
            </svg>
            <span class="name"><strong>{{ record.item }}</strong><span>{{ record.code }}</span></span>
            <span class="holder">{{ record.holder ? `With ${record.holder}` : "Available" }}</span>
            <svg class="stroke chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
          </button>
        </li>
      </ul>
      <div v-else class="empty">
        <strong>No matching items</strong>
        <button type="button" @click="search('')">Show all items</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lookup {
  --muted: #606b74;
  --detail: .9375rem;
  --ease: cubic-bezier(.22,.7,.3,1);
  --button-radius: 0;
  position: relative;
  width: min(1200px, 100% - clamp(48px, 10vw, 150px));
  margin: 34px auto 0;
  padding-block: clamp(52px, 5.5vw, 84px) clamp(66px, 6.7vw, 98px);
  border-top: 1px solid var(--line);
  scroll-margin-top: 116px;
  font-size: 1.125rem;
  display: grid;
  grid-template-columns: minmax(0, .84fr) minmax(0, 1.16fr);
  gap: clamp(32px, 6vw, 108px);
  align-items: start;
}
.lookup * { box-sizing: border-box; }
header { padding-top: 7px; }
h2 {
  margin: 0;
  font-size: var(--section-heading-size);
  line-height: 1.08;
  letter-spacing: -.03em;
  text-wrap: balance;
  font-weight: 450;
}
header p { max-width: 37ch; margin: 20px 0 0; color: var(--muted); line-height: 1.6; text-wrap: pretty; }
ul, dl, dd { margin: 0; padding: 0; list-style: none; }
strong { font-weight: 620; line-height: 1.4; letter-spacing: -.015em; }
button {
  background: none;
  font: inherit;
  color: inherit;
  border: none;
  padding: 0;
  min-height: 0;
  touch-action: manipulation;
  transition: none;
}
button:hover:not(:disabled) { transform: none; background: none; }
button:focus-visible { outline: 3px solid var(--blue); outline-offset: 4px; }
.examples { margin-top: 18px; line-height: 1.8; }
.examples button, .empty button {
  min-height: 44px;
  text-decoration: underline 1px #9aa3a9;
  text-underline-offset: .22em;
  font-weight: 540;
}
.examples button:hover, .empty button:hover, .lookup button:hover strong { color: var(--blue); }
.sample { min-height: 350px; }
.search { display: flex; align-items: center; gap: 13px; padding: 4px 8px 4px 18px; border: 1px solid #c9d0d4; border-radius: 12px; min-height: 56px; }
.search:focus-within { outline: 2px solid var(--blue); outline-offset: 2px; }
.stroke {
  width: 23px;
  height: 23px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.65;
}
.search input {
  padding: 0;
  margin: 0;
  min-width: 0;
  flex: 1;
  font: inherit;
  color: var(--ink);
  background: transparent;
  border: 0;
  border-radius: 0;
  outline: none;
  box-shadow: none;
  appearance: none;
}
.search input::placeholder { color: var(--muted); }
.search input::-webkit-search-cancel-button { display: none; }
.search button { display: grid; place-items: center; width: 44px; height: 44px; }
.lookup ul, .lookup .detail { margin-top: 14px; }
.lookup .result, .lookup .back {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 18px;
  min-height: 92px;
  text-align: left;
  padding-inline: 8px;
  border-bottom: 1px solid var(--line);
}
.result .stroke:first-child { width: 35px; height: 35px; }
.name { display: grid; gap: 2px; }
.name span, .back span { color: var(--muted); font-size: var(--detail); }
.holder, .back span { margin-left: auto; }
.result .chevron { color: var(--muted); width: 18px; }
.lookup .back { min-height: 76px; padding-inline: 0; gap: 10px; }
.detail dl > div { display: flex; gap: 14px; justify-content: space-between; padding: 17px 0; align-items: baseline; border-bottom: 1px solid var(--line); }
dt { color: var(--muted); font-size: var(--detail); font-variant-numeric: tabular-nums; }
dd { text-align: right; }
.empty { display: grid; justify-items: center; gap: 4px; padding: 70px 0; }
.announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .result .chevron { transition: transform .2s var(--ease); }
  .result:hover .chevron { transform: translateX(3px); }
}
@media (prefers-reduced-motion: no-preference) {
  .detail, .lookup ul { animation: reveal .24s var(--ease); }
  @keyframes reveal { from { opacity: 0; transform: translateY(3px); } }
}
@media (max-width: 1000px) {
  .lookup { width: calc(100% - 72px); }
}
@media (max-width: 960px) {
  .lookup .result { gap: 12px; padding-inline: 0; }
  .result .stroke:first-child { width: 29px; height: 29px; }
  .holder { font-size: var(--detail); }
}
@media (max-width: 720px) {
  .lookup {
    width: min(620px, 100% - 44px);
    margin-top: 22px;
    padding-block: 44px 52px;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  .lookup header { text-align: center; padding: 0; }
  .lookup header p { margin: 16px auto 0; }
  .examples { margin-top: 8px; }
  .sample { min-height: 315px; }
  .lookup .result { min-height: 80px; }
  .search { gap: 10px; padding-inline: 12px 5px; }
  .search input { font-size: 1rem; }
  .lookup .back { min-height: 66px; }
}
@media (max-width: 700px) {
  .lookup { font-size: 1rem; --detail: .875rem; }
}
@media (max-width: 405px) {
  .lookup .result { display: grid; grid-template-columns: auto 1fr auto; gap: 1px 15px; padding: 13px 0; }
  .result .stroke { grid-row: span 2; }
  .holder { grid-area: 2 / 2; margin: 0; }
  .name { display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap; }
  .search input::placeholder { font-size: .91rem; }
  .detail dl > div { display: grid; padding: 12px 0; gap: 3px; }
  .sample { min-height: 370px; }
}
@media (prefers-contrast: more) {
  .lookup { --muted: #374049; --line: #657077; }
  .search { border-color: currentColor; }
}
</style>
