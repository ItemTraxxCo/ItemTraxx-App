<template>
  <main class="page">
    <h1>Two-factor verification</h1>

    <template v-if="hasPendingChallenge">
      <p>Enter an authenticator code or a one-time backup code.</p>
      <label for="two-factor-code">Code</label>
      <input id="two-factor-code" v-model="code" autocomplete="one-time-code" />
      <button :disabled="busy || !code" @click="verifyTotp">Verify authenticator code</button>
      <button :disabled="busy || !code" @click="verifyBackup">Use backup code</button>
      <RouterLink to="/login" @click="returnToSignIn">Return to sign in</RouterLink>
    </template>

    <section v-else aria-live="polite">
      <p>There is no pending sign-in to verify. Start by signing in to receive a new verification challenge.</p>
      <RouterLink to="/login">Return to sign in</RouterLink>
    </section>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </main>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { authClient } from "../auth/client";
import { refreshAuthFromSession } from "../services/auth/sessionBootstrap";
import {
  clearPendingTwoFactorChallenge,
  hasPendingTwoFactorChallenge,
} from "../services/auth/twoFactorChallenge";
import { registerPrivilegedAdminStepUp } from "../services/privilegedStepUpService";
import { touchSuperAdminSession } from "../services/superOps/sessions";
import { getAuthState, markAdminVerified, setSecondaryAuth } from "../store/authState";

const router = useRouter();
const code = ref("");
const error = ref("");
const busy = ref(false);
const hasPendingChallenge = ref(hasPendingTwoFactorChallenge());

const returnToSignIn = () => {
  clearPendingTwoFactorChallenge();
  hasPendingChallenge.value = false;
};

const run = async (kind: "totp" | "backup") => {
  if (busy.value || !hasPendingChallenge.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = kind === "totp"
      ? await authClient.twoFactor.verifyTotp({ code: code.value, trustDevice: false })
      : await authClient.twoFactor.verifyBackupCode({ code: code.value, trustDevice: false });

    if (result.error) {
      if (result.error.message?.toLowerCase().includes("invalid two factor cookie")) {
        returnToSignIn();
        error.value = "This verification session expired. Sign in again to receive a new code.";
        return;
      }
      error.value = result.error.message ?? "Verification failed.";
      return;
    }

    // The challenge is one-time. Clear the UI marker after the server accepts
    // the code; it never substitutes for the server-side verification.
    returnToSignIn();
    await refreshAuthFromSession();
    const auth = getAuthState();
    if (auth.role === "workspace_admin" || auth.role === "individual_account") {
      await registerPrivilegedAdminStepUp();
      markAdminVerified();
    } else if (auth.role === "super_admin") {
      await touchSuperAdminSession({ loginLocation: "super_auth" });
      await registerPrivilegedAdminStepUp();
      setSecondaryAuth(true);
    }

    await router.replace(auth.role === "super_admin" ? "/super-admin" : "/");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Verification failed.";
  } finally {
    busy.value = false;
  }
};

const verifyTotp = () => run("totp");
const verifyBackup = () => run("backup");
</script>
