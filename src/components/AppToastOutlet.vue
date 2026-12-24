<template>
  <div
    v-if="toast.visible"
    :key="toast.id"
    class="toast app-toast-outlet"
    :class="[`app-toast-outlet--${toast.kind}`, { actionable: toast.undo }]"
    @animationend.self="onAnimationEnd"
    :role="toast.kind === 'error' ? 'alert' : 'status'"
    :aria-live="toast.kind === 'error' ? 'assertive' : 'polite'"
    aria-atomic="true"
  >
    <div class="toast-title">{{ toast.title }}</div>
    <div class="toast-body" data-session-replay-mask>{{ toast.message }}</div>
    <div v-if="toast.undo" class="toast-actions">
      <button type="button" class="toast-action-button" :aria-keyshortcuts="mac ? 'Meta+Z' : 'Control+Z'" @click="runUndo">
        {{ toast.undo.label }} <kbd aria-hidden="true">{{ mac ? "⌘ Z" : "Ctrl Z" }}</kbd>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { dismissUndo, getAppToastState } from "../store/appToast";

const toast = getAppToastState();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);

function onAnimationEnd(event: AnimationEvent) {
  if (event.animationName === "toast-out") dismissUndo(toast.id);
}

function runUndo() {
  const undo = toast.undo;
  if (!undo) return;
  dismissUndo(toast.id);
  void undo.run();
}

function onKey(event: KeyboardEvent) {
  if (!toast.undo || event.defaultPrevented || event.repeat || event.isComposing ||
      event.altKey || event.shiftKey || event.key.toLowerCase() !== "z" ||
      event.metaKey !== mac || event.ctrlKey === mac) return;
  // Scan fields use a shadow root. Keep native undo for typed text.
  const source = event.composedPath()[0];
  const emptyScan = event.target instanceof Element && event.target.matches("[data-queue-undo]") &&
    source instanceof HTMLInputElement && !source.value;
  if (!emptyScan && event.composedPath().some(node => node instanceof HTMLElement &&
      (node.isContentEditable || node.matches("input,textarea,select,[role=textbox]")))) return;
  if (document.querySelector('dialog[open], [aria-modal="true"]:not(.item-detail), .item-detail.creation')) return;
  event.preventDefault();
  runUndo();
}

onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<style scoped>
/* Checkout uses 90% document zoom on desktop. Only scale the toast in admin. */
@media (width > 760px) and (not (any-pointer: coarse)) {
  .manager ~ .app-toast-outlet { zoom: 90%; }
}
.manager ~ .app-toast-outlet, .toast.actionable {
  letter-spacing: -.21px; /* inherited from checkout’s 14px page at -.015em */
  box-sizing: border-box;
  max-width: min(420px, 100vw - 48px);
  overflow-wrap: anywhere;
  font-size: 15px;
}
.toast.actionable { animation-delay: 0s, 8s; }
.toast.actionable:is(:hover, :focus-within) { animation-play-state: running, paused; }
.toast-action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  letter-spacing: -.012em;
  transition: background-color 100ms, border-color 100ms;
}
.toast-action-button:hover:not(:disabled) { transform: none; }
@media (max-width: 400px) {
  .toast-action-button { flex-wrap: wrap; }
}
kbd {
  font: 500 11px/1.25 Inter, sans-serif;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 5px;
  white-space: nowrap;
}
@media (prefers-reduced-motion: reduce) {
  .manager ~ .app-toast-outlet, .toast.actionable { transform: none; opacity: 1; animation-name: none, toast-out; animation-duration: 0s, 1ms; }
}
</style>
