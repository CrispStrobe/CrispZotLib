import { copyOfficeSelection } from "./modules/librarySearch/officeCsl";
import { getString, initLocale } from "./utils/locale";
import { createZToolkit } from "./utils/ztoolkit";
import { initializeLibrarySearch } from "./modules/librarySearch/index";
import { teardownErrorHandling } from "./errorHandling";
import { NotificationService } from "./modules/librarySearch/notificationService";

async function onStartup() {
  try {
    await Promise.all([
      Zotero.initializationPromise,
      Zotero.unlockPromise,
      Zotero.uiReadyPromise,
    ]);

    // Initialize the toolkit first to ensure logging works
    if (!addon.data.ztoolkit) {
      addon.data.ztoolkit = createZToolkit();
    }

    ztoolkit.log("Plugin starting up");

    // Initialize the Library Search module
    initializeLibrarySearch();

    // Initialize locale
    initLocale();

    // Register preferences
    registerPreferences();
    if (!menuID && Zotero.MenuManager?.registerMenu) {
      try {
        menuID = Zotero.MenuManager.registerMenu({
          menuID: "librarysearch-tools",
          pluginID: addon.data.config.addonID,
          target: "main/menubar/tools",
          menus: [
            {
              menuType: "menuitem",
              l10nID: "librarysearch-tools-menu",
              onCommand: openSearch,
            },
            {
              menuType: "menuitem",
              l10nID: "librarysearch-copy-office",
              onCommand: copyOfficeSelection,
            },
          ],
        });
      } catch (error) {
        ztoolkit.log("Using legacy Tools menu", error);
      }
    }

    // Wait for main window to be ready
    const mainWindows = Zotero.getMainWindows();
    if (mainWindows && mainWindows.length > 0) {
      await Promise.all(mainWindows.map((win) => onMainWindowLoad(win)));
    } else {
      ztoolkit.log("No main windows found during startup");
    }

    // Show notification about Python transition
    NotificationService.showPythonTransitionNotice();

    ztoolkit.log("Plugin startup complete");
  } catch (e) {
    console.error("Error during LibrarySearch startup:", e);
  }
}

function registerPreferences() {
  try {
    Zotero.PreferencePanes.register({
      pluginID: addon.data.config.addonID,
      src: rootURI + "content/preferences.xhtml",
      label: getString("prefs-title"),
      image: `chrome://${addon.data.config.addonRef}/content/icons/favicon.png`,
    });
  } catch (e) {
    ztoolkit.log("Error registering preferences:", e);
  }
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  try {
    // Make sure ztoolkit is initialized
    if (!addon.data.ztoolkit) {
      addon.data.ztoolkit = createZToolkit();
    }

    // Inject the CSS into the main window for dark mode support
    injectDarkModeCSS(win);

    // Load locale files
    try {
      // @ts-ignore This is a moz feature
      win.MozXULElement.insertFTLIfNeeded(
        `${addon.data.config.addonRef}-mainWindow.ftl`,
      );
    } catch (e) {
      ztoolkit.log("Error loading FTL file:", e);
    }

    const views = win.document.querySelectorAll<LibraryView>("library-view");
    for (const view of views) onLibraryViewLoad(view);
    if (!views.length && Number.parseInt(Zotero.version) < 11) {
      addButton(
        win.document.getElementById("zotero-items-toolbar") ??
          win.document.getElementById("zotero-toolbar"),
      );
    }
    if (!menuID) registerToolsMenuItem(win);
  } catch (e) {
    console.error("Error in onMainWindowLoad:", e);
  }
}

/**
 * Injects the dark mode CSS into the main window
 */
function injectDarkModeCSS(win: Window) {
  try {
    const doc = win.document;
    if (!doc) {
      ztoolkit.log("No document available to inject CSS into");
      return;
    }

    // Check if our style is already injected
    if (doc.getElementById("librarysearch-dark-mode-css")) {
      return;
    }

    // Create a style element
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.id = "librarysearch-dark-mode-css";
    style.textContent = `
      /* Dark mode support for Library Search plugin */
      :root {
        --ls-background-color: #ffffff;
        --ls-text-color: #000000;
        --ls-border-color: #cccccc;
        --ls-highlight-color: #f0f0f0;
        --ls-button-bg: #f0f0f0;
        --ls-button-text: #000000;
        --ls-button-hover: #e0e0e0;
        --ls-dialog-bg: #ffffff;
        --ls-dialog-text: #000000;
        --ls-link-color: #0366d6;
        --ls-result-bg: #ffffff;
        --ls-result-border: #e0e0e0;
      }
      
      /* Dark mode variables */
      [data-theme="dark"] {
        --ls-background-color: #2a2a2e;
        --ls-text-color: #f9f9fa;
        --ls-border-color: #4a4a4f;
        --ls-highlight-color: #3a3a40;
        --ls-button-bg: #4a4a4f;
        --ls-button-text: #f9f9fa;
        --ls-button-hover: #5a5a5f;
        --ls-dialog-bg: #38383d;
        --ls-dialog-text: #f9f9fa;
        --ls-link-color: #45a1ff;
        --ls-result-bg: #2a2a2e;
        --ls-result-border: #4a4a4f;
      }
    `;

    // Add it to the document
    (doc.head ?? doc.documentElement)?.appendChild(style);
  } catch (e) {
    ztoolkit.log("Error injecting dark mode CSS:", e);
  }
}

let menuID: string | false = false;
type LibraryView = Element & { getElement?(id: string): Element | null };
const buttonClass = "librarysearch-toolbar-button";
const openSearch = () => addon.hooks.onDialogEvents("openSearch");

function onLibraryViewLoad(view: LibraryView) {
  addButton(
    view.getElement?.("zotero-items-toolbar") ??
      view.querySelector(".zotero-items-toolbar"),
  );
}

function onLibraryViewUnload(view: LibraryView) {
  view.querySelector(`.${buttonClass}`)?.remove();
}

function addButton(toolbar: Element | null) {
  if (!toolbar?.ownerDocument || toolbar.querySelector(`.${buttonClass}`))
    return;
  const button = toolbar.ownerDocument.createXULElement("toolbarbutton");
  button.setAttribute("class", `zotero-tb-button ${buttonClass}`);
  button.setAttribute("label", getString("toolbar-button-label"));
  button.setAttribute("tooltiptext", getString("toolbar-button-tooltip"));
  button.setAttribute(
    "image",
    "chrome://librarysearch/content/icons/favicon.png",
  );
  button.addEventListener("command", openSearch);
  const lookup = toolbar.querySelector(".zotero-tb-lookup");
  if (lookup) lookup.after(button);
  else toolbar.appendChild(button);
}

function registerToolsMenuItem(win: _ZoteroTypes.MainWindow) {
  const doc = win.document;
  const popup = doc.getElementById("menu_ToolsPopup");
  if (!popup || doc.getElementById("librarysearch-menu-item")) return;
  const item = doc.createXULElement("menuitem");
  item.id = "librarysearch-menu-item";
  item.setAttribute("label", getString("menu-item-label"));
  item.addEventListener("command", openSearch);
  popup.appendChild(item);
}

function onMainWindowUnload(win: Window) {
  win.document
    .querySelectorAll(
      `.${buttonClass}, #librarysearch-menu-item, #librarysearch-dark-mode-css`,
    )
    .forEach((node: Element) => node.remove());
  if (addon.data.dialog?.window?.opener === win)
    addon.data.dialog.window.close();
}

function onShutdown(): void {
  try {
    ztoolkit.log("Plugin shutting down");

    if (menuID) Zotero.MenuManager.unregisterMenu(menuID);
    menuID = false;
    for (const win of Zotero.getMainWindows()) onMainWindowUnload(win);
    teardownErrorHandling();

    ztoolkit.unregisterAll();

    if (addon.data.dialog?.window && !addon.data.dialog.window.closed) {
      addon.data.dialog.window.close();
    }

    // Remove addon object
    addon.data.alive = false;

    // Clean up Zotero.<addonInstance>
    if ((Zotero as any).LibrarySearch) {
      delete (Zotero as any).LibrarySearch;
    }
  } catch (e) {
    console.error("Error during plugin shutdown:", e);
  }
}

async function onDialogEvents(type: string, data?: any) {
  try {
    switch (type) {
      case "openSearch": {
        // Import the search dialog module dynamically
        const { openSearchDialog } =
          await import("./modules/librarySearch/searchDialog");
        await openSearchDialog();
        break;
      }
      default:
        break;
    }
  } catch (e) {
    ztoolkit.log("Error in onDialogEvents:", e);
    throw e; // Rethrow to allow handling by caller
  }
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onLibraryViewLoad,
  onLibraryViewUnload,
  onDialogEvents,
};
