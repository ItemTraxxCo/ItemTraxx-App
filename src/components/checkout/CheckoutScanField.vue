<template>
  <div ref="host" class="scan-field" data-session-replay-mask>
    <Teleport v-if="root" :to="root">
      <input
        ref="input"
        v-model="value"
        type="text"
        inputmode="text"
        enterkeyhint="enter"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck="false"
        data-session-replay-mask
        :aria-label="label"
        :placeholder="placeholder"
        :maxlength="maxlength"
        :disabled="disabled"
        :aria-invalid="invalid"
        @keydown.enter="onEnter"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";

defineProps<{ label: string; placeholder: string; disabled: boolean; invalid: boolean; maxlength?: number }>();
const value = defineModel<string>({ required: true });
const emit = defineEmits<{ scan: [] }>();
const host = ref<HTMLElement>();
const root = shallowRef<ShadowRoot>();
const input = ref<HTMLInputElement>();

// Keep one native input across both steps and isolate it from login autofill heuristics.
onMounted(() => {
  const shadow = host.value!.attachShadow({ mode: "open", delegatesFocus: true });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    input {
      width: 100%; min-width: 0; box-sizing: border-box; height: 36px;
      padding: 0 var(--scan-padding, 12px); font: inherit;
      letter-spacing: var(--scan-tracking, normal);
      box-shadow: var(--scan-shadow, none); font-size: var(--scan-size, 14px);
      color: var(--text); background: var(--surface);
      border: 1px solid var(--border); border-radius: var(--scan-radius, 11px);
    }
    @media (max-width: 760px), (any-pointer: coarse) {
      input { font-size: max(16px, 1rem); }
    }
    input:focus { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
    input[aria-invalid="true"] { border-color: var(--danger); }
    input::placeholder { color: var(--muted); }
    input:disabled { opacity: .6; }
  `);
  shadow.adoptedStyleSheets = [sheet];
  root.value = shadow;
});

function onEnter(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  if (!event.repeat) emit("scan");
}

defineExpose({
  focus(select = false) {
    input.value?.focus();
    if (select) input.value?.select();
  },
  hasTextFocus: () => !!root.value?.activeElement && !!value.value,
});
</script>
