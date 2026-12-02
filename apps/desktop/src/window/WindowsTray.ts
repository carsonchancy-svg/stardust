import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Electron from "electron";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopWindow from "./DesktopWindow.ts";

const { logInfo, logWarning } = makeComponentLogger("windows-tray");

// Keeps Stardust's background server and Bot Routines alive when closing the Windows window.
export const installWindowsTray = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "win32") return;

  const assetsOption = yield* Effect.serviceOption(DesktopAssets.DesktopAssets);
  if (Option.isNone(assetsOption)) return;
  const assets = assetsOption.value;

  const stateOption = yield* Effect.serviceOption(DesktopState.DesktopState);
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const electronApp = yield* ElectronApp.ElectronApp;
  const context = yield* Effect.context<
    DesktopWindow.DesktopWindow | ElectronApp.ElectronApp
  >();
  const runEffect = Effect.runPromiseWith(context);

  const iconPaths = yield* assets.iconPaths;
  const iconPath = Option.getOrUndefined(
    Option.orElse(iconPaths.ico, () => iconPaths.png),
  );
  if (!iconPath) {
    yield* logWarning("windows tray skipped: desktop icon asset was not found");
    return;
  }

  const image = Electron.nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    yield* logWarning("windows tray skipped: tray icon image was empty", { iconPath });
    return;
  }

  const showMainWindow = () => {
    void runEffect(desktopWindow.activate.pipe(Effect.ignoreCause));
  };

  const openBotWorkbench = () => {
    void runEffect(
      desktopWindow.activate.pipe(
        Effect.andThen(
          Effect.sync(() => {
            const win = Electron.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
            if (!win) return;
            void win.webContents
              .executeJavaScript(
                `if (window.location.pathname !== "/bots") { window.history.pushState({}, "", "/bots"); window.dispatchEvent(new PopStateEvent("popstate")); }`,
              )
              .catch(() => {});
          }),
        ),
        Effect.ignoreCause,
      ),
    );
  };

  const hideMainWindowToTray = () => {
    for (const win of Electron.BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.hide();
    }
  };

  const isQuitting = () =>
    Option.isSome(stateOption) ? Ref.getUnsafe(stateOption.value.quitting) : false;

  const installedWindows = new WeakSet<Electron.BrowserWindow>();
  const attachHideOnClose = (win: Electron.BrowserWindow) => {
    if (installedWindows.has(win)) return;
    installedWindows.add(win);
    win.on("close", (event) => {
      if (isQuitting() || win.isDestroyed()) return;
      event.preventDefault();
      win.hide();
    });
  };

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const tray = new Electron.Tray(image);
      tray.setToolTip("Stardust Agent - Bot Workbench");
      tray.setContextMenu(
        Electron.Menu.buildFromTemplate([
          { label: "Open Stardust", click: showMainWindow },
          { label: "Open Bot Workbench", click: openBotWorkbench },
          { label: "Hide to Tray (Keep Bots Running)", click: hideMainWindowToTray },
          { type: "separator" },
          {
            label: "Quit Stardust",
            click: () => {
              void runEffect(electronApp.quit);
            },
          },
        ]),
      );
      tray.on("click", showMainWindow);
      tray.on("double-click", showMainWindow);

      for (const win of Electron.BrowserWindow.getAllWindows()) {
        attachHideOnClose(win);
      }
      const onBrowserWindowCreated = (_event: Electron.Event, win: Electron.BrowserWindow) => {
        attachHideOnClose(win);
      };
      Electron.app.on("browser-window-created", onBrowserWindowCreated);

      return { tray, onBrowserWindowCreated };
    }),
    ({ tray, onBrowserWindowCreated }) =>
      Effect.sync(() => {
        Electron.app.removeListener("browser-window-created", onBrowserWindowCreated);
        if (!tray.isDestroyed()) {
          tray.destroy();
        }
      }),
  );

  yield* logInfo("windows system tray initialized", { iconPath });
}).pipe(Effect.withSpan("desktop.windowsTray.install"));
