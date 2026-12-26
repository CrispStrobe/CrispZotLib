import { afterEach, expect, it, vi } from "vitest";
import hooks from "../src/hooks";

afterEach(() => vi.unstubAllGlobals());

it("mounts one button per library view and removes only the closing view's button", () => {
  const onDialogEvents = vi.fn();
  vi.stubGlobal("addon", { data: {}, hooks: { onDialogEvents } });
  function view() {
    const button = {
      remove: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
    };
    const appendChild = vi.fn();
    const querySelector = (selector: string) =>
      selector === ".librarysearch-toolbar-button" &&
      appendChild.mock.calls.length
        ? button
        : null;
    const toolbar = {
      ownerDocument: { createXULElement: () => button },
      querySelector,
      appendChild,
    };
    const element = {
      querySelector,
      getElement: () => toolbar,
    } as unknown as Parameters<typeof hooks.onLibraryViewLoad>[0];
    return { element, button, appendChild };
  }
  const first = view(),
    second = view();
  hooks.onLibraryViewLoad(first.element);
  hooks.onLibraryViewLoad(first.element);
  hooks.onLibraryViewLoad(second.element);
  expect(first.appendChild).toHaveBeenCalledTimes(1);
  expect(second.appendChild).toHaveBeenCalledTimes(1);
  hooks.onLibraryViewUnload(first.element);
  expect(first.button.remove).toHaveBeenCalledOnce();
  expect(second.button.remove).not.toHaveBeenCalled();
  second.button.addEventListener.mock.calls[0][1]();
  expect(onDialogEvents).toHaveBeenCalledWith("openSearch");
});

it("leaves other windows and their dialogs running", () => {
  const close = vi.fn(),
    remove = vi.fn(),
    unregisterAll = vi.fn();
  const win = {
    document: { querySelectorAll: () => [{ remove }] },
  } as unknown as Window;
  vi.stubGlobal("ztoolkit", { unregisterAll });
  vi.stubGlobal("addon", {
    data: { dialog: { window: { opener: {}, close } } },
  });
  hooks.onMainWindowUnload(win);
  expect(remove).toHaveBeenCalledOnce();
  expect(unregisterAll).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});
