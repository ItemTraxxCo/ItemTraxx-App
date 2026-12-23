<template>
  <CheckoutScanField
    ref="field" v-model="value" :label="label" :placeholder="placeholder ?? ''"
    :maxlength="maxlength" :disabled="disabled ?? false" :invalid="!!invalid"
    @scan="submit"
  />
</template>
<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import CheckoutScanField from "../checkout/CheckoutScanField.vue";

const props = defineProps<
  { label: string; autofocus?: boolean; placeholder?: string; maxlength?: number; invalid?: boolean; disabled?: boolean }
>();
const value = defineModel<string>({ required: true });
const field = ref<InstanceType<typeof CheckoutScanField>>();
onMounted(async () => {
  if (props.autofocus) {
    await nextTick();
    field.value?.focus();
  }
});
function submit() {
  field.value?.$el.closest("form")?.requestSubmit();
}
</script>
