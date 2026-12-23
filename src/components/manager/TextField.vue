<template>
  <CheckoutScanField
    ref="field" v-model="value" :label="label" :placeholder="placeholder ?? ''"
    :maxlength="maxlength" :disabled="disabled ?? false" :invalid="!!invalid"
    @scan="submit"
  />
</template>
<script setup lang="ts">
import { ref } from "vue";
import CheckoutScanField from "../checkout/CheckoutScanField.vue";

defineProps<
  { label: string; placeholder?: string; maxlength?: number; invalid?: boolean; disabled?: boolean }
>();
const value = defineModel<string>({ required: true });
const field = ref<InstanceType<typeof CheckoutScanField>>();
function submit() {
  field.value?.$el.closest("form")?.requestSubmit();
}
</script>
