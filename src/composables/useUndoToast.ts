import { onScopeDispose, watch, type Ref } from "vue";
import { getAuthState } from "../store/authState";
import { dismissUndo, showAppToast, showUndoToast, type ToastUndo } from "../store/appToast";

export function useUndoToast() {
  const auth = getAuthState();
  let id = 0;
  let active = true;
  let generation = 0;
  const clearUndo = () => {
    generation++;
    dismissUndo(id);
  };
  watch(() => [auth.userId, auth.workspaceContextId, auth.isAuthenticated], clearUndo, { flush: "sync" });
  onScopeDispose(() => {
    active = false;
    clearUndo();
  });

  function offerUndo(title: string, message: string, run: ToastUndo["run"], label = "Undo", partial = false) {
    if (!active) return;
    id = showUndoToast(title, message, {
      label,
      async run() {
        try {
          await run();
        } catch {
          if (active) showAppToast("Undo failed", "Refresh and try again.");
        }
      },
    }, partial ? "error" : "success");
  }

  // Each mutation commits independently. Only undo rows that actually succeeded.
  async function runBatch<T>(targets: T[], busy: Ref<boolean>, noun: string, verb: string,
    apply: (row: T) => Promise<void>, reverse: (row: T) => Promise<void>) {
    if (!targets.length || busy.value) return;
    clearUndo();
    const version = generation;
    const completed: T[] = [];
    busy.value = true;
    try {
      for (const row of targets) {
        await apply(row);
        if (generation !== version) return;
        completed.push(row);
      }
    } catch {
      if (generation !== version) return;
      if (!completed.length) {
        showAppToast("Update failed", "No changes confirmed. Refresh and try again.");
        return;
      }
    } finally {
      busy.value = false;
    }
    const partial = completed.length !== targets.length;
    const count = completed.length;
    const message = `${count} ${noun}${count === 1 ? "" : "s"} ${verb}.`;
    offerUndo(partial ? "Update incomplete" : "Success", message, async () => {
      busy.value = true;
      let undone = 0;
      try {
        for (const row of completed) {
          await reverse(row);
          if (generation !== version) return;
          undone++;
        }
        showAppToast("Changes undone", `${count} ${noun}${count === 1 ? "" : "s"} restored.`, "success");
      } catch {
        if (generation === version) showAppToast("Undo incomplete", `${undone} of ${count} restored. Refresh and try again.`);
      } finally {
        busy.value = false;
      }
    }, "Undo", partial);
  }
  return { offerUndo, clearUndo, runBatch };
}
