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
  if (event.composedPath().some(node => node instanceof HTMLElement &&
      (node.isContentEditable || node.matches("input,textarea,select,[role=textbox]")))) return;
  if (document.querySelector('dialog[open], [aria-modal="true"]:not(.item-detail), .item-detail.creation')) return;
  event.preventDefault();
  runUndo();
}

onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<style scoped>
.toast.actionable {
  animation-delay: 0s, 8s;
  box-sizing: border-box;
  max-width: min(420px, 100vw - 48px);
  overflow-wrap: anywhere;
  font-size: 15px;
}
.toast.actionable:is(:hover, :focus-within) { animation-play-state: running, paused; }
.toast-action-button { display: inline-flex; align-items: center; gap: 8px; }
kbd {
  font: 500 11px/1.25 Inter, sans-serif;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 5px;
}
@media (prefers-reduced-motion: reduce) {
  .toast.actionable { transform: none; opacity: 1; animation-name: none, toast-out; animation-duration: 0s, 1ms; }
}
</style>
