<template>
  <div v-if="!pending.length" class="auth-loading-page">
    <div class="auth-loading-card" :inert="signingOut">
      <p v-if="isLoading" role="status">Checking your account…</p>
      <template v-else-if="errorMessage">
        <p role="alert">{{ errorMessage }}</p>
        <button type="button" @click="refresh">Try again</button>
        <button type="button" @click="reload">Reload page</button>
        <button type="button" @click="signOut">Sign out</button>
      </template>
    </div>
  </div>
  <dialog v-else ref="dialog" aria-labelledby="agreement-title" closedby="none" @cancel.prevent>
    <form autocomplete="off" :inert="signingOut" @submit.prevent="submit">
      <header>
        <h1 id="agreement-title" tabindex="-1" autofocus>
          {{ organization ? "Organization agreement" : "Individual terms" }}
        </h1>
        <p v-if="organization">Review the agreement for <strong>{{ workspaceName || "your organization" }}</strong> before signing on its behalf.</p>
        <p v-else>Review the terms for your individual ItemTraxx account.</p>
      </header>
      <div class="documents">
        <a v-for="doc in pending" :key="doc.document_type" :href="doc.url_path" target="_blank" rel="noopener noreferrer">
          <span>{{ doc.title }} <span aria-hidden="true">↗</span></span>
          <small>Version {{ doc.document_version }} · Effective {{ formatDate(doc.effective_at) }}</small>
        </a>
      </div>
      <div v-if="organization" class="fields" data-session-replay-mask>
        <label>Full name
          <input v-model.trim="fullName" required maxlength="160" autocomplete="off" :disabled="isSubmitting" />
        </label>
        <label>Work email
          <input v-model.trim="workEmail" type="email" required maxlength="254" autocomplete="off" :disabled="isSubmitting" />
        </label>
      </div>
      <label class="agreement">
        <input v-model="agreed" type="checkbox" required :disabled="isSubmitting" />
        <span v-if="organization">I represent that I am authorized to bind this organization and I agree to the listed documents on its behalf.</span>
        <span v-else>I agree to the ItemTraxx Terms of Service.</span>
      </label>
      <p v-if="agreed && validationError" role="alert">{{ validationError }}</p>
      <div v-if="errorMessage" role="alert">
        {{ errorMessage }}
        <button type="button" @click="refresh">Refresh status</button>
      </div>
      <footer>
        <button type="button" :disabled="isSubmitting" @click="signOut">Sign out</button>
        <button type="submit" class="button-primary" :disabled="!ready || isSubmitting">
          {{ isSubmitting ? "Saving…" : "Agree and continue" }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { requireSignatoryEmail, requireSignatoryName } from "../../../supabase/functions/_shared/legalAcceptance";
import { useLegalAcceptance } from "../../composables/useLegalAcceptance";
import { useLogout } from "../../composables/useLogout";
import type { LegalSession } from "../../services/legalAcceptanceService";

const props = defineProps<{ session: LegalSession; workspaceName?: string | null }>();
const emit = defineEmits<{ clear: [] }>();
const organization = props.session.expected_role === "workspace_admin";
const { pending, isLoading, isSubmitting, errorMessage, refresh, accept } =
  useLegalAcceptance(props.session, () => emit("clear"));
const dialog = ref<HTMLDialogElement>();
const fullName = ref("");
const workEmail = ref("");
const agreed = ref(false);
const signingOut = ref(false);
// Toasts outside a modal dialog are inert. Keep logout failures actionable here.
const { logout } = useLogout(message => { errorMessage.value = message; });
async function signOut() {
  if (signingOut.value || isSubmitting.value) return;
  signingOut.value = true;
  try {
    await logout();
  } catch {
    errorMessage.value = "Unable to complete logout. Please try again.";
  } finally {
    signingOut.value = false;
  }
}
const reload = () => window.location.reload();
const validationError = computed(() => {
  if (!organization) return "";
  try {
    requireSignatoryName(fullName.value);
  } catch {
    return fullName.value ? "Retype your full name using letters and no hidden characters." : "Enter your full name.";
  }
  try {
    requireSignatoryEmail(workEmail.value);
  } catch {
    return "Enter a valid work email address.";
  }
  return "";
});
const ready = computed(() => agreed.value && !validationError.value);
const formatDate = (date: string) => new Date(date).toLocaleDateString("en-US", {
  dateStyle: "long", timeZone: "UTC",
});

watch(dialog, (element) => {
  agreed.value = false;
  fullName.value = "";
  workEmail.value = "";
  element?.showModal();
}, { flush: "post" });
onMounted(refresh);

function submit() {
  if (!ready.value || signingOut.value) return;
  void accept(organization
    ? { full_name: fullName.value, work_email: workEmail.value, authorized: true }
    : undefined);
}
</script>

<style scoped>
dialog {
  box-sizing: border-box;
  width: min(32rem, calc(100% - 2rem));
  max-height: calc(100dvh - 2rem);
  padding: clamp(1.25rem, 5vw, 2rem);
  border: 1px solid var(--border);
  border-radius: 1rem;
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 1.2rem 4rem #0002;
}
dialog::backdrop { background: rgb(15 23 42 / 55%); }
form, .fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.2rem; }
h1 { font-size: 1.5rem; margin: 0; }
p { margin: .6rem 0 0; color: var(--muted); overflow-wrap: anywhere; }
.documents { border: 1px solid var(--border); border-radius: .65rem; }
a { display: grid; gap: .25rem; padding: .85rem 1rem; overflow-wrap: anywhere; }
a + a { border-top: 1px solid var(--border); }
small { color: var(--muted); }
label { font-size: .95rem; line-height: 1.45; }
.fields label { display: grid; gap: .35rem; font-weight: 600; }
input { min-width: 0; font-size: 1rem; }
.agreement { display: flex; gap: .6rem; cursor: pointer; }
.agreement input { width: 1.1rem; height: 1.1rem; flex: none; margin: .15rem 0 0; }
[role="alert"] { color: var(--danger); overflow-wrap: anywhere; }
.auth-loading-card { min-width: 0; box-sizing: border-box; }
.auth-loading-card button { margin: .5rem .25rem 0; }
footer { display: flex; flex-wrap: wrap-reverse; justify-content: space-between; gap: .75rem; }
button:disabled { opacity: .55; cursor: not-allowed; }
</style>
