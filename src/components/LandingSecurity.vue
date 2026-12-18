<script setup lang="ts">
import { nextTick, ref } from "vue";

defineProps<{ logo: string }>();

// Precomputed Code 128 widths for CAM-A73 keep the barcode library off the landing page.
const cameraBars = "2 1 1 2 1 4 1 3 1 3 2 1 1 1 1 3 2 3 1 1 3 1 2 3 1 2 2 1 3 2 1 1 1 3 2 3 3 1 2 1 3 1 2 2 1 1 3 2 1 2 1 3 2 2 2 3 3 1 1 1 2";
const safeguards = [
  {
    label: "Data encryption",
    value: "256-bit encryption",
    description: "ItemTraxx protects sensitive borrower data using AES-256-GCM encryption, with independent encryption keys for each workspace. Sensitive information is encrypted before storage and protected against undetected tampering.",
    link: "Review data safeguards",
    href: "/legal/dpa",
  },
  {
    label: "Connection",
    value: "HTTPS / TLS 1.3",
    description: "Data traveling between your device and ItemTraxx services is encrypted using HTTPS and TLS 1.3*, protecting it from being read if intercepted.",
    note: "* TLS 1.3 where available.",
    link: "Explore connection security",
    href: "/security",
  },
  {
    label: "User isolation",
    value: "Database-enforced",
    description: "Security policies enforced at both the database engine and server level keep your workspace’s records separate from other workspaces, even when sharing underlying infrastructure. Role-based permissions further restrict access within your organization.",
    link: "Explore access controls",
    href: "/security",
  },
  {
    label: "Authentication",
    value: "Passkeys, MFA & SSO",
    description: "Protect your account with passkeys, two-factor authentication, and single sign-on through SAML 2.0 or OpenID Connect.*",
    note: "* Single sign-on requires a Workspace or Enterprise plan.",
    link: "Review sign-in protections",
    href: "/security",
  },
  {
    label: "Data privacy",
    value: "No data sales",
    description: "We never sell personal information or use it for advertising. Optional analytics and diagnostics require your consent. We use pseudonymous identifiers, data masking, and redaction to minimize exposure of personal information.",
    link: "Read the privacy policy",
    href: "/legal/privacy",
  },
  {
    label: "Activity tracking",
    value: "Audit logs",
    description: "Transaction history and administrative audit logs provide visibility into who performed actions and when. Review checkout activity, returns, and administrative changes across your workspace.",
    link: "Explore audit logging",
    href: "/security",
  },
  {
    label: "Vendor security",
    value: "Vetted providers",
    description: "We review the security and privacy practices of our third-party service providers. Providers that process customer data are contractually required to maintain safeguards at least as protective as our own data processing commitments.",
    link: "View our subprocessors",
    href: "/legal/subprocessors",
  },
];
const selected = ref(0);
const details = ref<HTMLElement | null>(null);

async function selectSafeguard(index: number) {
  selected.value = index;
  if (!window.matchMedia("(max-width: 720px)").matches) return;

  // On phones the explanation sits below all seven rows.
  await nextTick();
  details.value?.scrollIntoView({
    block: "nearest",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
}
</script>

<template>
  <section id="security" class="security" aria-labelledby="security-title">
    <div class="security-inner">
      <header>
        <strong>Security and trust</strong>
        <h2 id="security-title">Behind every checkout.</h2>
        <p>Explore the safeguards that protect your data, your accounts, and your organization.</p>
      </header>
      <div class="receipt">
        <div class="paper" role="group" aria-label="Security overview">
          <img class="receipt-logo" :src="logo" alt="ItemTraxx" width="152" height="50" loading="lazy">
          <div class="rows">
            <button
              v-for="(safeguard, index) in safeguards"
              :key="safeguard.label"
              type="button"
              :aria-controls="`safeguard-${index}`"
              :aria-pressed="selected === index"
              @click="selectSafeguard(index)"
            >
              <span>{{ safeguard.label }}</span>
              <strong>{{ safeguard.value }}</strong>
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m9 5 7 7-7 7" />
              </svg>
            </button>
          </div>
          <div class="barcode">
            <svg viewBox="0 0 112 20" aria-hidden="true">
              <path d="M0 10H112" stroke="currentColor" stroke-width="20" :stroke-dasharray="cameraBars" />
            </svg>
            <span>CAM-A73</span>
          </div>
        </div>
      </div>
      <div ref="details" class="details" aria-live="polite">
        <article
          v-for="(safeguard, index) in safeguards"
          :id="`safeguard-${index}`"
          :key="safeguard.label"
          :aria-hidden="selected !== index"
          :inert="selected !== index"
        >
          <h3>{{ safeguard.label }}</h3>
          <p>{{ safeguard.description }}</p>
          <p v-if="safeguard.note" class="note">{{ safeguard.note }}</p>
          <a :href="safeguard.href" target="_blank" rel="noopener">
            {{ safeguard.link }}
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 19 19 5M5 5h14v14" />
            </svg>
          </a>
        </article>
      </div>
      <a class="trust-link" href="/trust" target="_blank" rel="noopener">
        Visit our Trust Center
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 19 19 5M5 5h14v14" />
        </svg>
      </a>
    </div>
  </section>
</template>

<style scoped>
.security {
  --detail: .9375rem;
  --muted: #626c76;
  padding-block: clamp(64px, 6.7vw, 106px);
  border-bottom: 1px solid #eceeef;
  scroll-margin-top: 82px;
  font-size: 1.125rem;
}
.security-inner {
  display: grid;
  grid-template-columns: minmax(0, .96fr) minmax(0, 1.04fr);
  column-gap: clamp(44px, 7.6vw, 128px);
  align-items: center;
  width: min(1150px, 100% - clamp(48px, 10vw, 150px));
  margin-inline: auto;
}
header { align-self: end; }
strong { color: var(--ink); font-weight: 620; letter-spacing: -.015em; }
h2 {
  margin: 17px 0 0;
  font-size: var(--section-heading-size);
  font-weight: 450;
  letter-spacing: -.03em;
  line-height: 1.08;
  text-wrap: balance;
}
h3 {
  margin: 0;
  font-size: clamp(1.6875rem, 3.4vw, 2.5rem);
  font-weight: 520;
  letter-spacing: -.025em;
  line-height: 1.12;
  text-wrap: balance;
}
p { color: var(--muted); line-height: 1.65; text-wrap: pretty; }
header p { margin: 20px 0 0; max-width: 42ch; }
.icon {
  width: 1em;
  height: 1.12em;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.receipt {
  grid-area: 1 / 1 / span 2;
  position: relative;
  isolation: isolate;
  container-type: inline-size;
  width: min(100% - 15px, 470px);
  margin: 10px auto 16px;
  filter: drop-shadow(0 2px 2px #1b394019) drop-shadow(0 20px 30px #23323911);
}
/* Both sheets share the same torn edge. */
.receipt::before, .paper {
  mask: linear-gradient(black 0 0) top / 100% calc(100% - 7px) no-repeat,
        conic-gradient(from 135deg at 50% 0, transparent 90deg, #000 0) bottom center / 16px 8px repeat-x;
}
.receipt::before {
  content: "";
  position: absolute;
  inset: 0;
  background: #d6eeec;
  border: 1px solid #bcd8d6;
  transform: rotate(-4deg) translate(-4px, 4px);
  z-index: -1;
}
.paper {
  --button-radius: 7px;
  padding: 18px clamp(18px, 7cqw, 34px) 30px;
  background: linear-gradient(180deg, #fff, #fefefb);
  border: 1px solid #dce1df;
}
.receipt-logo { display: block; height: auto; width: min(46%, 152px); margin: 0 auto 12px; }
.rows { display: grid; gap: 2px; padding: 12px 0; border-block: 1.5px dashed #c8cfce; }
.rows button {
  display: grid;
  grid-template-columns: max-content 1fr auto;
  align-items: center;
  margin-inline: -13px;
  padding: 5px 13px;
  gap: 10px;
  min-height: 51px;
  border: none;
  background: none;
  color: var(--muted);
  font: inherit;
  text-align: left;
  touch-action: manipulation;
  transition: none;
}
.rows strong { text-align: right; text-wrap: balance; }
.rows button:hover:not(:disabled) { transform: none; background: #f2f5f4; }
.rows button[aria-pressed="true"], .rows button[aria-pressed="true"]:hover { color: var(--ink); background: #e3f3f1; }
.rows .icon { color: #687679; }
.rows button[aria-pressed="true"] .icon { transform: translateX(3px); color: var(--ink); }
.barcode { display: grid; justify-items: center; gap: 5px; margin-top: 18px; font-size: var(--detail); letter-spacing: .18em; }
.barcode svg { width: min(70%, 200px); }

/* Keep space for the longest explanation when switching rows. */
.details { display: grid; align-self: start; padding-top: clamp(35px, 4vw, 57px); }
article { grid-area: 1 / 1; }
article[aria-hidden="true"] { opacity: 0; pointer-events: none; }
article p { margin: 16px 0; max-width: 45ch; }
.note { font-size: var(--detail); }
a {
  display: inline-flex;
  align-items: center;
  gap: .44em;
  padding-block: .42em;
  font-weight: 540;
  color: var(--ink);
  text-decoration: underline 1px #9aa3a9;
  text-underline-offset: .22em;
}
a:hover { color: var(--blue); text-decoration-color: currentColor; }
a .icon { width: .94em; flex-shrink: 0; }
.trust-link { grid-area: 3 / 1; justify-self: center; margin-top: 9px; }
:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }

@container (max-width: 420px) {
  .rows button { font-size: 1rem; gap: 6px; }
}
@container (max-width: 365px) {
  .rows button { font-size: var(--detail); gap: 5px; }
  .paper { padding-inline: 18px; }
}
@container (max-width: 320px) {
  .rows button { font-size: .875rem; line-height: 1.25; }
}
@media (min-width: 721px) and (max-width: 1000px) {
  .security-inner { width: calc(100% - 72px); }
}
@media (max-width: 720px) {
  .security { padding-block: 44px 52px; }
  .security-inner { display: flex; flex-direction: column; width: min(620px, 100% - 44px); text-align: center; }
  header, .details { align-self: center; }
  h2 { margin-top: 13px; }
  header p { margin-top: 14px; text-wrap: balance; }
  .receipt { width: min(100% - 12px, 408px); margin: 32px auto 0; }
  .receipt-logo { width: min(46%, 126px); margin-bottom: 8px; }
  .paper { padding-block: 10px 22px; }
  .rows { gap: 1px; padding-block: 7px; }
  .rows button { min-height: 46px; }
  .rows .icon { transform: rotate(90deg); }
  .rows button[aria-pressed="true"] .icon { transform: rotate(90deg) translateX(2px); }
  .barcode { margin-top: 12px; gap: 3px; }
  .barcode svg { width: 150px; }
  .details { scroll-margin-bottom: 12px; }
  article p { margin: 13px auto; }
  .trust-link { margin-top: 12px; }
}
@media (max-width: 700px) {
  .security { font-size: 1rem; --detail: .875rem; }
  h3 { font-size: clamp(1.5625rem, 7vw, 1.875rem); }
  p { line-height: 1.6; }
}
@media (prefers-reduced-motion: no-preference) {
  .rows button { transition: background-color .15s, color .15s; }
  .rows .icon { transition: transform .22s cubic-bezier(.22,.7,.3,1); }
  article { transition: opacity .2s ease; }
  article[aria-hidden="true"] { transition-duration: .1s; }
}
@media (prefers-contrast: more) {
  .security { --muted: #374049; }
}
</style>
