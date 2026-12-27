// Loaded with `-r` into the main process of the app under test on a Mac (mac-quiet.mjs), before the
// app's own code. mac-quiet.m makes windows unseen and never active; this file keeps the app's own
// questions answering as they would for a window a person looks at (focus is kept here and told by
// events), and stops what leaves the app: links, files, shortcuts, login items, banners, dialogs, sound.
const { existsSync, promises: fs } = require("node:fs");
const { types } = require("node:util");
const electron = require("electron");
const { app, BrowserWindow, Menu, Notification, desktopCapturer, dialog, globalShortcut, shell, systemPreferences } =
	electron;

// Any failure here ends the process: an uncaught error would open a system error box, and an app that
// went on would show its windows.
try {
	const native = process.env.NAMZU_E2E_QUIET_LIBRARY;
	// Without the library a window could be seen, so the app does not start.
	if (!native || !existsSync(native)) throw new Error("the quiet library is missing");
	process.dlopen({ exports: {} }, native);

	// The app reads its own command line; take this preload back out of it.
	const at = process.argv.indexOf(__filename);
	if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);

	const sw = app.commandLine;
	sw.appendSwitch("mute-audio");
	sw.appendSwitch("use-fake-device-for-media-stream");
	sw.appendSwitch(
		"disable-features",
		[sw.getSwitchValue("disable-features"), "MacWebContentsOcclusion"].filter(Boolean).join(","),
	);

	// Electron hands out some modules (globalShortcut) as a proxy: a read gives the member of the object
	// behind it, so only an assignment reaches that object, and a property defined on the proxy is never
	// read. Each member is read back, and the app does not start while one of them is still the real one.
	const patch = (module, target, methods) => {
		for (const [name, value] of Object.entries(methods)) {
			if (types.isProxy(target)) target[name] = value;
			else Object.defineProperty(target, name, { configurable: true, writable: true, value });
			if (Object.getOwnPropertyDescriptor(target, name)?.value !== value)
				throw new Error(`the app under test would reach the real ${module}.${name}: its stand-in does not take`);
		}
	};

	patch("shell", shell, {
		openExternal: async () => {},
		openPath: async () => "",
		showItemInFolder: () => {},
		beep: () => {},
		// Not the person's Trash.
		trashItem: (path) => fs.rm(path, { recursive: true }),
	});

	// The harness replaces the two a flow drives; these hold for everything before that and for the rest.
	const answer = (args) => args.at(-1)?.cancelId ?? 0;
	patch("dialog", dialog, {
		showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
		showOpenDialogSync: () => undefined,
		showSaveDialog: async () => ({ canceled: true, filePath: "" }),
		showSaveDialogSync: () => undefined,
		showMessageBox: async (...args) => ({ response: answer(args), checkboxChecked: false }),
		showMessageBoxSync: (...args) => answer(args),
		showErrorBox: (title, content) => process.stderr.write(`error box: ${title}: ${content}\n`),
	});

	const shortcuts = new Map();
	patch("globalShortcut", globalShortcut, {
		register: (accelerator, run) => !!shortcuts.set(accelerator, run),
		registerAll: (accelerators, run) => {
			for (const accelerator of accelerators) shortcuts.set(accelerator, run);
		},
		isRegistered: (accelerator) => shortcuts.has(accelerator),
		unregister: (accelerator) => void shortcuts.delete(accelerator),
		unregisterAll: () => shortcuts.clear(),
	});

	patch("Notification", Notification.prototype, {
		show() {
			this.emit("show", {});
		},
		close() {
			this.emit("close", {});
		},
	});

	patch("Menu", Menu.prototype, {
		popup(options) {
			this.quietPopup = options;
			this.emit("menu-will-show");
		},
		closePopup() {
			this.emit("menu-will-close");
			this.quietPopup?.callback?.();
			this.quietPopup = undefined;
		},
	});

	patch("desktopCapturer", desktopCapturer, { getSources: async () => [] });
	patch("systemPreferences", systemPreferences, { askForMediaAccess: async () => false, isTrustedAccessibilityClient: () => false });
	patch("app", app, {
		setLoginItemSettings: () => {},
		setAsDefaultProtocolClient: () => false,
		removeAsDefaultProtocolClient: () => false,
		moveToApplicationsFolder: () => false,
		addRecentDocument: () => {},
		setActivationPolicy: () => {},
		focus: () => {},
	});
	if (app.dock) patch("app.dock", app.dock, { show: async () => {}, bounce: () => 0 });

	// A relaunched app is quiet too.
	const relaunch = app.relaunch.bind(app);
	patch("app", app, {
		relaunch: (options = {}) => relaunch({ ...options, args: ["-r", __filename, ...(options.args ?? process.argv.slice(1))] }),
	});

	if (process.env.NAMZU_E2E_SHOW_WINDOWS !== "1") {
		const real = BrowserWindow.prototype;
		const { showInactive, hide } = real;
		let focused = null;
		const alive = (window) => window && !window.isDestroyed();
		const unfocus = (window) => {
			if (focused !== window || !window) return;
			focused = null;
			if (!alive(window)) return;
			window.emit("blur", { sender: window });
			app.emit("browser-window-blur", {}, window);
		};
		const focus = (window) => {
			if (!alive(window) || focused === window || !window.isFocusable()) return;
			unfocus(focused);
			focused = window;
			window.emit("focus", { sender: window });
			app.emit("browser-window-focus", {}, window);
		};
		const minimized = new WeakSet();
		const fullScreen = new WeakSet();
		const shownByCall = new WeakSet();
		const { restore, isMinimized, isVisible } = real;
		const setVisibleOnAllWorkspaces = real.setVisibleOnAllWorkspaces;
		patch("BrowserWindow", real, {
			show() {
				shownByCall.add(this);
				showInactive.call(this);
				focus(this);
				// The recording chooser fills itself on "show", which an unseen window may never say. It is said
				// here, so only for a window the app itself asked to show.
				if (this.getTitle() === "Record your screen") this.emit("show", { sender: this });
			},
			showInactive() {
				shownByCall.add(this);
				showInactive.call(this);
			},
			isVisible() {
				return !minimized.has(this) && isVisible.call(this);
			},
			hide() {
				hide.call(this);
				unfocus(this);
			},
			focus() {
				if (this.isVisible()) focus(this);
			},
			blur() {
				unfocus(this);
			},
			isFocused() {
				return focused === this;
			},
			minimize() {
				if (minimized.has(this)) return;
				minimized.add(this);
				unfocus(this);
				this.emit("minimize", { sender: this });
			},
			restore() {
				if (!minimized.delete(this)) return restore.call(this);
				this.emit("restore", { sender: this });
			},
			isMinimized() {
				return minimized.has(this) || isMinimized.call(this);
			},
			setFullScreen(flag) {
				if (flag === fullScreen.has(this)) return;
				if (flag) fullScreen.add(this);
				else fullScreen.delete(this);
				this.emit(flag ? "enter-full-screen" : "leave-full-screen", { sender: this });
			},
			isFullScreen() {
				return fullScreen.has(this);
			},
			setSimpleFullScreen: () => {},
			setKiosk: () => {},
			// Without this the call turns the app into a foreground one, with a Dock icon.
			setVisibleOnAllWorkspaces(visible, options) {
				setVisibleOnAllWorkspaces.call(this, visible, { ...options, skipTransformProcessType: true });
			},
		});
		patch("BrowserWindow", BrowserWindow, { getFocusedWindow: () => (alive(focused) ? focused : null) });
		// The zoom keys ask which page has them. An unseen window's page never does, so it is the focused one's.
		const { getFocusedWebContents } = electron.webContents;
		patch("webContents", electron.webContents, {
			getFocusedWebContents: () =>
				getFocusedWebContents.call(electron.webContents) ?? (alive(focused) ? focused.webContents : null),
		});
		// A window made to be shown is shown by the engine, not through show(): give it the focus it would get.
		app.on("browser-window-created", (_event, window) => {
			window.once("closed", () => {
				if (focused === window) focused = null;
			});
			setImmediate(() => alive(window) && !shownByCall.has(window) && window.isVisible() && focus(window));
		});
	}
} catch (error) {
	process.stderr.write(`quiet preload failed: ${error?.stack ?? error}\n`);
	process.exit(97);
}
