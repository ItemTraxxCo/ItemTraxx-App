import { nextTick, type Ref, watch } from "vue";
import { useRoute } from "vue-router";

export function useRecordJump(
  loading: Ref<boolean>,
  open: (id: string, edit: boolean) => void,
  clear: () => void,
) {
  const route = useRoute();
  watch([() => route.fullPath, loading], async (_, __, cleanup) => {
    if (loading.value) return;
    const { focus, detail, edit } = route.query;
    if (typeof (detail || edit) === "string") {
      open(String(detail || edit), !!edit);
      return;
    }
    if (typeof focus !== "string") return;
    clear();
    let disposed = false;
    cleanup(() => disposed = true);
    await nextTick();
    for (let n = 0; n < 20 && !disposed; n++) {
      const row = document.querySelector<HTMLElement>('[data-record="' + CSS.escape(focus) + '"]');
      if (row && row.getClientRects().length) {
        row.scrollIntoView({ block: "center" });
        row.focus({ preventScroll: true });
        requestAnimationFrame(() => row.classList.add("spotlight"));
        setTimeout(() => row.classList.remove("spotlight"), 1850);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }, { immediate: true, flush: "post" });
}

export function useListTools(loading: Ref<boolean>, bulk: Ref<boolean>, creating: Ref<boolean>) {
  const route = useRoute();
  watch(() => route.query?.bulk, (value) => {
    bulk.value = value === "1";
  });
  watch(() => route.query?.add, (value) => {
    creating.value = value === "1";
  });
  watch([loading, () => route.query?.archives], async ([busy, archives]) => {
    if (busy || archives !== "1") return;
    await nextTick();
    const heading = document.getElementById("archives");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }, { immediate: true, flush: "post" });
}
