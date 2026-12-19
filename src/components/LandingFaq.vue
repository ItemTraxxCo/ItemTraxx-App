<script setup lang="ts">
import templateUrl from "../assets/item-import-template.csv?url&no-inline";
import FaqAccordion, { type FaqQuestion } from "./FaqAccordion.vue";
import FaqLink from "./FaqLink.vue";

const contactSales = { label: "Contact sales", href: "/contact-sales" };
const contactSupport = { label: "Contact support", href: "/contact-support" };
const moreLinks = [{ label: "View all FAQs", href: "/faq" }, contactSupport];
const questions: FaqQuestion[] = [
  {
    id: "imports",
    question: "Can I bring my existing data?",
    answer: "Yes. You can import your inventory from a CSV file on your own, or our team can help you prepare your data and walk you through the import.",
    links: [
      { label: "Download CSV template", href: templateUrl, download: "item-import-template.csv" },
      { label: "Get help importing", href: "/contact-support" },
    ],
  },
  {
    id: "scanning",
    question: "Do I need a barcode scanner?",
    answer: "No. Use the camera on a supported device or type in the code. You can keep your existing barcodes and QR codes or print new labels with ItemTraxx.",
    links: [{ label: "See how checkout works", href: "/getting-started" }],
  },
  {
    id: "offline",
    question: "What if I lose my internet connection?",
    answer: "Download an offline pack to your device while connected. For the next 24 hours, you can record checkouts and returns offline and sync them when you reconnect. In Account Settings, open Offline downloads to choose when your device downloads a pack.",
  },
  {
    id: "pricing",
    question: "How much does ItemTraxx cost?",
    answer: "Individual plans are $7 a month or $70 a year. Workspace pricing depends on the number of tenant accounts, with a one-time onboarding fee in the first year.",
    links: [{ label: "Compare plans", href: "/pricing" }, contactSales],
  },
  {
    id: "setup",
    question: "How do I get set up?",
    answer: "Tell us what you lend out and how many teams need access. We’ll help you set up an individual account or a shared workspace. Then add your items and borrowers to run your first checkout.",
    links: [contactSales],
  },
  {
    id: "demo",
    question: "Can I try ItemTraxx before I decide?",
    answer: "Yes. Follow a checkout and return in the interactive demo, then explore on your own. It uses sample data, so you can try it without uploading your inventory.",
    links: [{ label: "Try the demo", href: "/demo" }],
  },
  {
    id: "support",
    question: "Who can help if I get stuck?",
    answer: "For help with sign-in, account access, or checkouts, use the in-app chat powered by Intercom or contact support below. We’re usually available, but not 24/7. If we’re offline, leave a message and we’ll reply when we’re back.",
    links: [contactSupport],
  },
];
</script>

<template>
  <section id="faq" class="faq" aria-labelledby="faq-title">
    <div class="faq-inner">
      <h2 id="faq-title">Frequently asked questions.</h2>
      <FaqAccordion class="questions" :questions="questions" />
      <div class="more">
        <FaqLink v-for="link in moreLinks" :key="link.href" v-bind="link" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.faq {
  --muted: #626c76;
  padding-block: clamp(64px, 6.7vw, 106px);
  border-bottom: 1px solid #eceeef;
  scroll-margin-top: 82px;
  font-size: 1.125rem;
}
.faq-inner {
  display: grid;
  grid-template-columns: minmax(0, .84fr) minmax(0, 1.16fr);
  grid-template-rows: auto 1fr;
  column-gap: clamp(40px, 7vw, 112px);
  align-items: start;
  width: min(1200px, 100% - clamp(48px, 10vw, 150px));
  margin-inline: auto;
}
h2 {
  margin: 12px 0 0;
  font-size: var(--section-heading-size);
  font-weight: 450;
  letter-spacing: -.03em;
  line-height: 1.08;
  text-wrap: balance;
}
.questions { grid-area: 1 / 2 / span 2; }
.more { display: flex; flex-wrap: wrap; gap: 0 27px; margin-top: 24px; }
.more a { min-height: 48px; }

@media (min-width: 721px) and (max-width: 1000px) {
  .faq-inner { width: calc(100% - 72px); }
}
@media (min-width: 721px) and (max-width: 960px) {
  .faq-inner { column-gap: 32px; }
}
@media (max-width: 720px) {
  .faq { padding-block: 44px 52px; }
  .faq-inner { width: min(620px, 100% - 44px); grid-template-columns: 1fr; }
  h2 { text-align: center; margin: 0; }
  .questions { grid-area: auto; margin-top: 33px; }
  .more { justify-content: center; column-gap: 22px; }
}
@media (max-width: 700px) {
  .faq { font-size: 1rem; }
}
@media (prefers-contrast: more) {
  .faq { --muted: #374049; --line: #657077; }
}
</style>
