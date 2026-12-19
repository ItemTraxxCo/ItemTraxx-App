<script setup lang="ts">
import { ref } from "vue";
import LandingWorkspaceIllustration from "./LandingWorkspaceIllustration.vue";

const setups = [
  {
    id: "individual",
    label: "On your own",
    description: "Track your gear, borrowers, and returns with an individual account. You don’t need a workspace to get started.",
    name: "My inventory",
    subtitle: "Individual account",
    sites: [{ type: "desk", name: "My gear" }],
  },
  {
    id: "team",
    label: "With a team",
    description: "Give each team its own tenant account. Share items and borrowers across the entire workspace, or limit access to specific tenants.",
    name: "Acme Studios",
    subtitle: "Workspace",
    sites: [
      { type: "studio", name: "Studio" },
      { type: "shop", name: "Workshop" },
    ],
  },
  {
    id: "locations",
    label: "Across locations",
    description: "Each location handles its own checkouts. Workspace admins manage shared inventory, set access, and review activity across every transaction.",
    name: "Summit Supply",
    subtitle: "Enterprise workspace",
    sites: [
      { type: "studio", name: "San Francisco" },
      { type: "office", name: "Seattle" },
      { type: "shop", name: "Boston" },
    ],
  },
] as const;

const selected = ref<(typeof setups)[number]["id"]>("individual");
</script>

<template>
  <section id="workspaces" class="workspaces" aria-labelledby="workspaces-title">
    <div class="workspaces-inner">
      <header>
        <strong>Workspaces</strong>
        <h2 id="workspaces-title">Built for every scale.</h2>
      </header>
      <div class="setups">
        <div v-for="setup in setups" :key="setup.id" class="setup">
          <h3>
            <button
              type="button"
              :aria-controls="`workspace-${setup.id}`"
              :aria-expanded="selected === setup.id"
              :aria-disabled="selected === setup.id"
              @click="selected = setup.id"
            >
              {{ setup.label }}
              <span aria-hidden="true"></span>
            </button>
          </h3>
          <div :id="`workspace-${setup.id}`" class="answer" :aria-hidden="selected !== setup.id">
            <div><p>{{ setup.description }}</p></div>
          </div>
        </div>
      </div>
      <div class="network" aria-live="polite">
        <figure
          v-for="setup in setups"
          :key="setup.id"
          :aria-hidden="selected !== setup.id"
          :inert="selected !== setup.id"
        >
          <figcaption>
            <img src="/brand/logo-mark-96.png" alt="" width="48" height="48" loading="lazy">
            <div>
              <strong>{{ setup.name }}</strong>
              <span>{{ setup.subtitle }}</span>
            </div>
          </figcaption>
          <svg class="connections" viewBox="0 0 600 102" preserveAspectRatio="none" aria-hidden="true">
            <path v-if="setup.sites.length === 3" d="M300 0V100M100 100V63Q100 43 120 43H480Q500 43 500 63V100" />
            <path v-else-if="setup.sites.length === 2" d="M300 0V43M150 100V63Q150 43 170 43H430Q450 43 450 63V100" />
            <path v-else d="M300 0V100" />
          </svg>
          <div class="sites">
            <div v-for="site in setup.sites" :key="site.name">
              <LandingWorkspaceIllustration :type="site.type" />
              <strong>{{ site.name }}</strong>
            </div>
          </div>
        </figure>
      </div>
    </div>
  </section>
</template>

<style scoped>
.workspaces {
  --detail: .9375rem;
  padding-block: clamp(64px, 6.7vw, 106px);
  border-bottom: 1px solid #eceeef;
  scroll-margin-top: 82px;
  font-size: 1.125rem;
}
.workspaces-inner {
  display: grid;
  grid-template-columns: .9fr 1.1fr;
  column-gap: clamp(32px, 6vw, 96px);
  align-items: center;
  width: min(1240px, 100% - clamp(48px, 10vw, 150px));
  margin-inline: auto;
}
strong { font-weight: 620; letter-spacing: -.015em; }
h2 {
  max-width: 17ch;
  margin: 17px 0 0;
  font-size: var(--section-heading-size);
  font-weight: 450;
  letter-spacing: -.03em;
  line-height: 1.08;
  text-wrap: balance;
}

.setups { margin-top: clamp(34px, 4vw, 58px); border-bottom: 1px solid var(--line); }
.setup { border-top: 1px solid var(--line); }
h3 { margin: 0; font: inherit; }
.setup button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 72px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  font-weight: 620;
  letter-spacing: -.015em;
  touch-action: manipulation;
}
.setup button:hover:not(:disabled) { transform: none; background: none; }
.setup button:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
.setup button[aria-expanded="true"] { cursor: default; }
.setup button[aria-expanded="false"]:hover span { color: var(--blue); }
.setup button span { display: grid; place-items: center; width: 24px; height: 24px; margin-inline-end: 3px; }
.setup button span::before, .setup button span::after {
  content: "";
  grid-area: 1 / 1;
  width: 17px;
  height: 1.6px;
  background: currentColor;
}
.setup button[aria-expanded="false"] span::after { transform: rotate(90deg); }
.answer { display: grid; grid-template-rows: 1fr; }
.answer[aria-hidden="true"] { grid-template-rows: 0fr; opacity: 0; }
.answer > div { min-height: 0; overflow: hidden; }
.answer p { margin: 0; padding: 0 28px 25px 0; color: var(--muted); line-height: 1.65; text-wrap: pretty; }

/* Stack diagrams in one cell to keep the largest one's footprint during switches. */
.network {
  display: grid;
  grid-area: 1 / 2 / span 2;
  container-type: inline-size;
  width: 100%;
}
figure {
  grid-area: 1 / 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 0;
}
figure[aria-hidden="true"] { opacity: 0; }
figcaption {
  display: flex;
  align-items: center;
  gap: 17px;
  padding: 15px 25px 15px 18px;
  background: #fff;
  border: 1px solid #d5dfe1;
  border-radius: 15px;
  box-shadow: 0 2px 4px #142c3210, 0 12px 24px -12px #12373923;
}
figcaption span { display: block; color: var(--muted); font-size: var(--detail); }
.connections { width: 100%; height: clamp(60px, 16cqw, 115px); fill: none; stroke: #689894; }
.connections path { vector-effect: non-scaling-stroke; stroke-width: 1.3px; }
.sites { display: flex; width: 100%; text-align: center; }
.sites > div { flex: 1; display: grid; justify-items: center; align-content: start; }
.sites svg { width: 90%; max-width: 31cqw; margin-bottom: 12px; }
.sites > div:only-child svg { max-width: 33cqw; margin-block: -1cqw calc(12px - 1cqw); }
.sites > div::before {
  content: "";
  width: 7px;
  height: 7px;
  margin: -5px 0 7px;
  background: #187870;
  border-radius: 50%;
}

@media (min-width: 721px) and (max-width: 1000px) {
  .workspaces-inner { width: calc(100% - 72px); grid-template-columns: 1fr 1.08fr; column-gap: 30px; }
  .sites strong { font-size: var(--detail); }
  .answer p { padding-right: 0; }
  .setup button { min-height: 62px; }
}
@media (max-width: 720px) {
  .workspaces { padding-block: 44px 52px; }
  .workspaces-inner { display: flex; flex-direction: column; width: min(620px, 100% - 44px); }
  header { text-align: center; }
  h2 { max-width: 21ch; margin-top: 13px; }
  .network { order: 2; margin-top: 42px; max-width: 450px; }
  .setups { order: 3; width: 100%; margin-top: 36px; }
  .setup button { min-height: 59px; }
  .answer p { padding: 0 5px 18px 0; }
  figcaption { padding: 10px 17px 10px 12px; gap: 12px; }
  figcaption img { width: 38px; height: 38px; }
  .sites svg { margin-bottom: 8px; }
}
@media (max-width: 700px) {
  .workspaces { font-size: 1rem; --detail: .875rem; }
  .answer p { line-height: 1.6; }
}
@media (max-width: 370px) {
  .sites strong { font-size: var(--detail); }
}
@media (prefers-reduced-motion: no-preference) {
  .workspaces { --ease: cubic-bezier(.22,.7,.3,1); }
  .setup button span::after { transition: transform .23s var(--ease); }
  .answer { transition: grid-template-rows .26s var(--ease), opacity .17s ease-out; }
  figure { transition: opacity .22s ease-out; }
  figure[aria-hidden="true"] { transition-duration: .1s; }
  .sites svg { transition: transform .28s var(--ease); }
  figure[aria-hidden="true"] .sites svg { transform: translateY(6px); }
}
@media (prefers-contrast: more) {
  .workspaces { --muted: #374049; --line: #657077; }
}
</style>
