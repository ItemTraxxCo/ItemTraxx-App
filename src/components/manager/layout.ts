import { computed, inject, type InjectionKey, reactive, ref } from "vue";
import { useManagerContext } from "../../composables/useManagerContext";
import { type Layout, managerRequest } from "../../services/managerService";
import { getAuthState } from "../../store/authState";
import { showAppToast } from "../../store/appToast";
import { fetchWorkspaceSettings } from "../../services/adminOpsService";

export const managerKey: InjectionKey<ReturnType<typeof createLayout>> = Symbol();
export const useLayout = () => inject(managerKey)!;
export function createLayout() {
  const auth = getAuthState();
  const key = "itx:manager:v1:" + auth.workspaceContextId + ":" + auth.userId;
  const { managerRoot, managerPath, isIndividualAccount: individual } = useManagerContext();
  const layout = reactive<Layout>({
    collapsed: false,
    shortcuts: ["item", "borrower", "export", "barcodes"],
  });
  const flags = ref<Awaited<ReturnType<typeof fetchWorkspaceSettings>>["feature_flags"]>();
  const links = computed(() =>
    [
      { icon: "home", label: "Overview", to: managerRoot.value },
      { icon: "box", label: "Items", to: managerPath("/items") },
      { icon: "people", label: "Borrowers", to: managerPath("/borrowers") },
      { icon: "log", label: "Item logs", to: managerPath("/logs") },
      { icon: "scan", label: "Checkout & return", to: "/checkout", hide: !individual.value },
      { icon: "back", label: "Quick return", to: managerPath("/return") },
      {
        icon: "status",
        label: "Item status",
        to: managerPath("/item-status"),
        hide: flags.value?.enable_status_tracking === false,
      },
      {
        icon: "upload",
        label: "Bulk item import",
        to: managerPath("/item-import"),
        hide: flags.value?.enable_bulk_item_import === false,
      },
      {
        icon: "code",
        label: "Barcode generator",
        to: managerPath("/barcodes"),
        hide: flags.value?.enable_barcode_generator === false,
      },
      { icon: "team", label: "Workspace settings", to: "/settings/organization", hide: individual.value },
      {
        icon: "user",
        label: "Account settings",
        to: individual.value ? "/account/settings" : "/settings/account",
      },
    ].filter((l) => !l.hide)
  );
  const shortcuts = computed(() =>
    [
      { id: "item", label: "Add item", icon: "plus", to: managerPath("/items?add=1") },
      { id: "borrower", label: "Add borrower", icon: "people", to: managerPath("/borrowers?add=1") },
      { id: "export", label: "Export", icon: "export", to: "" },
      { id: "barcodes", label: "Print barcodes", icon: "code", to: managerPath("/barcodes") },
      { id: "checkout", label: "Checkout & return", icon: "scan", to: "/checkout" },
      { id: "accounts", label: "Accounts", icon: "team", to: "/admin/accounts" },
      { id: "status", label: "Item status", icon: "status", to: managerPath("/item-status") },
    ].filter((s) =>
      ["item", "borrower", "export"].includes(s.id) || links.value.some((l) => l.icon === s.icon)
    )
  );
  const changed = new Set<string>();
  const current = () => key === "itx:manager:v1:" + auth.workspaceContextId + ":" + auth.userId;
  function apply(data: Partial<Layout>) {
    if (typeof data?.collapsed === "boolean" && !changed.has("collapsed")) layout.collapsed = data.collapsed;
    if (Array.isArray(data?.shortcuts) && !changed.has("shortcuts")) {
      layout.shortcuts = data.shortcuts.filter((v) => typeof v === "string").slice(0, 4);
    }
  }
  function cache() {
    try {
      localStorage.setItem(key, JSON.stringify(layout));
    } catch { /* Storage may be unavailable. */ }
  }
  try {
    apply(JSON.parse(localStorage.getItem(key) || "{}"));
  } catch { /* Ignore invalid cached settings. */ }
  const counts = reactive<{ box?: number; people?: number }>({});
  void fetchWorkspaceSettings().then((s) => {
    flags.value = s.feature_flags;
    counts.box ??= s.active_items;
    counts.people ??= s.active_borrowers;
  }).catch(() => {});
  let pending = managerRequest<Partial<Layout>>("layout_get").then((data) => {
    apply(data);
    cache();
  }).catch(() => {});
  function save(patch: Partial<Layout>) {
    Object.keys(patch).forEach((k) => changed.add(k));
    Object.assign(layout, patch);
    cache();
    pending = pending.then(async () => {
      if (current()) await managerRequest("layout_save", patch);
    })
      .catch(() => showAppToast("Preferences", "Couldn’t sync this change to your account."));
  }
  // Short-lived navigation state stays in this account's mounted shell.
  const itemReturn = ref<{ id: string; search: string; status: string; scroll: number }>();
  const archivedFromOverview = ref<{ id: string; name: string }>();
  return { links, layout, shortcuts, save, flags, itemReturn, archivedFromOverview, counts };
}
