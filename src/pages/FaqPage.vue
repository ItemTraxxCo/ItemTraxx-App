<template>
  <div class="page faq-page-public">
    <div class="faq-nav">
      <RouterLink class="brand-mark" to="/" aria-label="ItemTraxx home">
        <img :src="brandLogoUrl" width="190" height="50" alt="ItemTraxx Co" />
      </RouterLink>
      <RouterLink class="back-link" to="/">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        Back to home
      </RouterLink>
    </div>
    <main class="faq-content">
      <header>
        <h1>Frequently asked questions.</h1>
        <div class="actions">
          <FaqLink v-bind="contactSupport" />
          <FaqLink v-bind="contactSales" />
        </div>
      </header>
      <div class="groups">
        <section v-for="group in faqGroups" :key="group.id" :aria-labelledby="group.id">
          <h2 :id="group.id">{{ group.title }}</h2>
          <FaqAccordion :questions="group.items" />
        </section>
      </div>
    </main>
    <PublicFooter />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { RouterLink } from "vue-router";
import FaqAccordion, { type FaqQuestion } from "../components/FaqAccordion.vue";
import FaqLink from "../components/FaqLink.vue";
import PublicFooter from "../components/PublicFooter.vue";

const lightBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_LIGHT_URL as string | undefined;
const darkBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_DARK_URL as string | undefined;
const themeMode = ref<"light" | "dark">(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
const brandLogoUrl = computed(() =>
  themeMode.value === "light"
    ? lightBrandLogoUrl || "/brand/logo-light.png"
    : darkBrandLogoUrl || "/brand/logo-dark.png"
);
let themeObserver: MutationObserver | null = null;

const contactSupport = { label: "Contact support", href: "/contact-support" };
const contactSales = { label: "Contact sales", href: "/contact-sales" };
const faqGroups: { id: string; title: string; items: FaqQuestion[] }[] = [
  {
    id: "getting-started",
    title: "Getting started",
    items: [
      {
        id: "start",
        question: "How quickly can I get started?",
        answer: "ItemTraxx can be set up quickly. Contact support, get your account provisioned, and then sign in to begin managing inventory.",
        links: [contactSupport, { label: "Getting started guide", href: "/getting-started" }],
      },
      {
        id: "organization",
        question: "Do I need a district or organization setup to use ItemTraxx?",
        answer: "No. You can use an individual account without setting up a workspace for a district or organization.",
      },
      {
        id: "self-serve",
        question: "Is ItemTraxx self-serve?",
        answer: "Core setup and onboarding are support-led. Our team will help you set up the right account for your needs.",
        links: [contactSales],
      },
      {
        id: "audience",
        question: "Who is ItemTraxx for?",
        answer: "ItemTraxx is for anyone who lends out inventory, from individuals and small teams to businesses, schools, districts, and other organizations.",
        links: [{ label: "Explore use cases", href: "/#use-cases" }],
      },
    ],
  },
  {
    id: "product-use",
    title: "Product use",
    items: [
      {
        id: "items",
        question: "What kinds of items can I track?",
        answer: "You can track tools, cameras, laptops, and other equipment that moves between people, rooms, or teams.",
      },
      {
        id: "history",
        question: "Does ItemTraxx keep transaction history?",
        answer: "Yes. Checkout, return, and related administrative activity are retained so teams can review who had what item and when it moved.",
      },
      {
        id: "tenant",
        question: "Can multiple people use the same tenant?",
        answer: "Yes. ItemTraxx supports shared operational use with role-based access so the right people can check out inventory or manage admin workflows.",
        links: [{ label: "Explore workspaces", href: "/#workspaces" }],
      },
      {
        id: "management",
        question: "Can admins manage borrowers and items separately?",
        answer: "Yes. Admins have separate pages for managing borrowers, updating inventory, and reviewing logs.",
      },
      {
        id: "already-checked-out",
        question: "What happens if an item is already checked out?",
        answer: "ItemTraxx is designed to prevent conflicting checkout state. If an item is already assigned to another borrower, it should not be available for a second checkout until it is returned.",
      },
      {
        id: "mobile",
        question: "Does ItemTraxx work on mobile?",
        answer: "Yes. ItemTraxx is designed to work across modern desktop and mobile environments, including operator flows that need to be usable on smaller screens.",
      },
    ],
  },
  {
    id: "plans-and-access",
    title: "Plans and access",
    items: [
      {
        id: "teams",
        question: "Can it work for schools and small teams?",
        answer: "Yes. Small teams, classrooms, school programs, and districts can all track shared items as people borrow and return them.",
      },
      {
        id: "individual",
        question: "Can I use ItemTraxx as an individual user?",
        answer: "Yes. ItemTraxx also supports individual use, in addition to district and organization plans.",
      },
      {
        id: "pricing",
        question: "How does pricing work?",
        answer: "Individual plans are available monthly or annually. Workspace pricing depends on the number of tenant accounts. Contact sales for education pricing or a custom quote.",
        links: [{ label: "Compare plans", href: "/pricing" }, contactSales],
      },
      {
        id: "demo",
        question: "Can I request a demo before committing?",
        answer: "Yes. Try the interactive demo with sample data or request a walkthrough with our team.",
        links: [{ label: "Try the demo", href: "/demo" }, { label: "Request a demo", href: "/request-demo" }],
      },
    ],
  },
  {
    id: "support-and-trust",
    title: "Support and trust",
    items: [
      {
        id: "report-issue",
        question: "How do I report a bug or operational issue?",
        answer: "Use Contact Support. Include the issue details, what you were trying to do, and any screenshots or context that help reproduction.",
        links: [contactSupport],
      },
      {
        id: "login",
        question: "How do I get help with login or account access issues?",
        answer: "Tell support which device and browser you used and where you got stuck. Never send passwords or access codes.",
        links: [contactSupport],
      },
      {
        id: "privacy",
        question: "Where can I review security and privacy information?",
        answer: "Visit our Trust Center for security, privacy, and legal resources. You can also review our cookie notice and accessibility information.",
        links: [{ label: "Visit our Trust Center", href: "/trust" }, { label: "Privacy policy", href: "/legal/privacy" }],
      },
      {
        id: "status",
        question: "Where can I check whether ItemTraxx is currently up?",
        answer: "Use the public status page for current service health and incident visibility.",
        links: [{ label: "View system status", href: "https://status.itemtraxx.com/" }],
      },
    ],
  },
];

onMounted(() => {
  const syncTheme = () => {
    themeMode.value = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  };

  syncTheme();
  themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
});

onUnmounted(() => {
  if (themeObserver) {
    themeObserver.disconnect();
    themeObserver = null;
  }
});
</script>

<style scoped>
.faq-page-public {
  --ink: #171a20;
  --muted: #626c76;
  --line: #dfe4e8;
  --blue: #145ca4;
  max-width: 1200px;
  padding-top: env(safe-area-inset-top, 0px);
  color: var(--ink);
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-optical-sizing: auto;
}

html[data-theme="dark"] .faq-page-public {
  --ink: var(--text);
  --muted: #b6bec5;
  --line: #363b40;
  --blue: #98c9ff;
}

.faq-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand-mark img {
  display: block;
  width: min(190px, 42vw);
  height: auto;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: .5em;
  min-height: 44px;
  font-size: .9375rem;
  color: var(--ink);
}

.back-link svg {
  width: 1.2em;
  height: 1.2em;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
}

.back-link:hover { color: var(--blue); }
.faq-nav a:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }

.faq-content {
  display: grid;
  grid-template-columns: minmax(0, .84fr) minmax(0, 1.16fr);
  column-gap: clamp(40px, 7vw, 112px);
  align-items: start;
  padding-block: clamp(64px, 6.7vw, 106px);
  border-bottom: 1px solid var(--line);
  font-size: 1.125rem;
}

header {
  position: sticky;
  top: 56px;
}

h1 {
  margin: 0;
  font-size: clamp(2.125rem, 4.2vw + .75rem, 3.625rem);
  font-weight: 450;
  line-height: 1.08;
  letter-spacing: -.03em;
  text-wrap: balance;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0 27px;
  margin-top: 24px;
}

.actions a { min-height: 48px; box-sizing: border-box; }
.groups { display: grid; gap: clamp(48px, 5.5vw, 72px); }

h2 {
  margin: 0 0 22px;
  font-size: clamp(1.5rem, 2.4vw, 2rem);
  font-weight: 520;
  line-height: 1.12;
  letter-spacing: -.025em;
}

@media (max-width: 960px) {
  .faq-content { column-gap: 32px; }
}

@media (max-width: 720px) {
  .faq-page-public { max-width: 620px; }
  .faq-content {
    grid-template-columns: minmax(0, 1fr);
    gap: 44px;
    padding-block: 44px 52px;
  }
  header { position: static; text-align: center; }
  .actions { justify-content: center; column-gap: 22px; margin-top: 16px; }
  h2 { margin-bottom: 16px; }
}

@media (max-width: 700px) {
  .faq-content { font-size: 1rem; }
}

@media (prefers-contrast: more) {
  .faq-content { --muted: var(--ink); --line: var(--ink); }
}
</style>
