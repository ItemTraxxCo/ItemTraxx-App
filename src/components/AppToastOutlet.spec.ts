import { mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import AppToastOutlet from "./AppToastOutlet.vue";
import { dismissUndo, getAppToastState, showAppToast, showUndoToast } from "../store/appToast";

afterEach(() => {
  dismissUndo(getAppToastState().id);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

for (const mac of [true, false]) {
  it(`uses only the ${mac ? "Mac" : "PC"} undo shortcut and drops the action after fade-out`, async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(mac ? "MacIntel" : "Win32");
    const outlet = mount(AppToastOutlet);
    const run = vi.fn();
    const press = (overrides: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent("keydown", {
      cancelable: true, key: "z", metaKey: mac, ctrlKey: !mac, ...overrides,
    }));
    showUndoToast("Archived", "Camera", {label:"Undo", run});
    await nextTick();
    expect(outlet.get("kbd").text()).toBe(mac ? "⌘ Z" : "Ctrl Z");
    expect(press({shiftKey:true})).toBe(true);
    expect(press({repeat:true})).toBe(true);
    expect(press({metaKey:!mac,ctrlKey:mac})).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(press()).toBe(false);
    expect(press()).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    showUndoToast("Archived", "Tripod", {label:"Undo", run});
    await nextTick();
    await outlet.get(".toast").trigger("animationend",{animationName:"toast-out"});
    expect(outlet.find(".toast").exists()).toBe(false);
    expect(press()).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    outlet.unmount();
  });
}

it("replaces an action with ordinary feedback without leaving a hidden undo", async () => {
  vi.useFakeTimers();
  const outlet = mount(AppToastOutlet);
  showUndoToast("Archived", "Camera", {label:"Undo",run:vi.fn()});
  showAppToast("Error", "Could not load records.");
  await vi.advanceTimersByTimeAsync(1);
  expect(outlet.findAll(".toast")).toHaveLength(1);
  expect(outlet.get(".toast").text()).toContain("Could not load records.");
  expect(getAppToastState().undo).toBeNull();
  await vi.advanceTimersByTimeAsync(4000);
  expect(outlet.find(".toast").exists()).toBe(false);
  outlet.unmount();
});
