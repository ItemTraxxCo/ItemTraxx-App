<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import Glyph from "../manager/Glyph.vue";
defineProps<{ title: string; wide?: boolean; form?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const prior = document.activeElement;
function keys(e: KeyboardEvent) {
  const layer = panel.value?.parentElement;
  if (
    !layer ||
    Array.from(document.querySelectorAll(".sa-modal-backdrop,.stepup-overlay")).at(-1) !== layer ||
    document.querySelector("dialog[open],.stepup-overlay")
  )
    return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    emit("close");
  }
  if (e.key !== "Tab") return;
  const controls = Array.from(
    panel.value!.querySelectorAll<HTMLElement>(
      'button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],summary,[tabindex="0"]',
    ),
  ).filter((el) => el.getClientRects().length);
  const first = controls[0],
    last = controls.at(-1);
  if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) {
    e.preventDefault();
    last?.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first?.focus();
  }
}
function validate(event: Event) {
  if (event instanceof SubmitEvent && event.submitter instanceof HTMLButtonElement && event.submitter.formNoValidate) return;
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  form.classList.add("attempted");
  const invalid = form.querySelector<HTMLElement>(":invalid");
  if (invalid) {
    event.preventDefault();
    event.stopPropagation();
    invalid.focus();
  }
}
onMounted(() => {
  panel.value?.querySelectorAll("form").forEach((form) => (form.noValidate = true));
  panel.value?.querySelector<HTMLButtonElement>(".section-title button")?.focus({ preventScroll: true });
  document.addEventListener("keydown", keys, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", keys, true);
  if (prior instanceof HTMLElement) prior.focus({ preventScroll: true });
});
</script>
<template>
  <div class="sa-modal-backdrop" :class="{ 'sa-top': form }" @click.self="emit('close')">
    <section
      ref="panel"
      class="sa-modal platform-dialog"
      :class="{ wide }"
      @submit.capture="validate"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
      data-session-replay-mask
    >
      <div class="section-title">
        <h2>{{ title }}</h2>
        <button class="quiet square" type="button" aria-label="Close" @click="emit('close')">
          <Glyph name="close" />
        </button>
      </div>
      <div class="form-scroll"><slot /></div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </section>
  </div>
</template>
