<template>
  <PlatformDialog class="stepup-modal" v-if="visible" :title="title" @close="!busy && emit('cancel')">
      <p class="muted" data-session-replay-mask>{{ message }}</p>
      <p v-if="error" class="stepup-error" role="alert">{{ error }}</p>
      <label>
        Confirm phrase
        <input
          v-model="confirmPhrase"
          type="text"
          placeholder="Type CONFIRM"
          autocomplete="off"
        />
      </label>
      <label>
        Super Admin Password
        <input
          v-model="superPassword"
          type="password"
          placeholder="Enter super admin password"
          autocomplete="off"
        />
      </label>
      <div class="actions">
        <button type="button" :disabled="busy" @click="$emit('cancel')">Cancel</button>
        <button
          type="button"
          class="button-primary"
          :disabled="!canConfirm"
          @click="submit"
        >
          {{ busy ? "Confirming…" : confirmLabel }}
        </button>
      </div>
  </PlatformDialog>
</template>

<script setup lang="ts">
import PlatformDialog from "./superadmin/PlatformDialog.vue";
import { computed, ref, watch } from "vue";

const props = defineProps<{
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "confirm", payload: { superPassword: string; confirmPhrase: string }): void;
}>();

const confirmPhrase = ref("");
const superPassword = ref("");

watch(
  () => props.visible,
  (value) => {
    if (value) {
      confirmPhrase.value = "";
      superPassword.value = "";
    }
  }
);

const canConfirm = computed(
  () => !props.busy && confirmPhrase.value.trim() === "CONFIRM" && superPassword.value.trim().length > 0
);

const submit = () => {
  if (!canConfirm.value) return;
  emit("confirm", {
    superPassword: superPassword.value,
    confirmPhrase: confirmPhrase.value.trim(),
  });
};
</script>

<style scoped>
.stepup-error {color:var(--danger)}
</style>
