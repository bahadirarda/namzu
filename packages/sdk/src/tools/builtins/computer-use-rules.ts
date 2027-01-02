/**
 * What is decided about `computer_use` without the tool: its name, which providers can drive it, and
 * which applications it may touch. A host asks these at every start, and the tool itself
 * (`computer-use.ts`) is large, so a host that loads the tool on first use reads only this.
 */
import { modelReadsImages, resolveProviderCapabilities } from '../../provider/capabilities.js'
import type { LLMProvider } from '../../types/provider/index.js'
import type { BrowserWindowsSetting } from './computer-use.js'

export const COMPUTER_USE_TOOL_NAME = 'computer_use' as const

/**
 * The tool a conversation model holds in place of `computer_use` when the screen steps run on
 * another (faster) model: it hands a screen task over in words and gets a short result and one
 * final picture back. The host defines it; the name lives here so the places that treat the
 * screen's pictures and calls specially (attachments, early starts) name the same tool.
 */
export const COMPUTER_TASK_TOOL_NAME = 'computer_task' as const

/** How an application name is compared: trimmed, lower case, without a trailing `.exe`. */
export function deniedAppKey(app: string): string {
	return app
		.trim()
		.toLowerCase()
		.replace(/\.exe$/, '')
}

/**
 * Why `provider` cannot drive `computer_use`, or undefined when it can.
 *
 * The tool's only way to show the model the screen is an image in a tool
 * result. A driver that declares `supportsToolResultImages: false` replaces
 * that image with a line of text, so the model acts on a screen it has never
 * seen while every call reports success. Pass the answer to
 * {@link ComputerUseToolOptions.unavailableReason}.
 */
export function computerUseUnavailableReason(
	provider: Pick<LLMProvider, 'id' | 'capabilities' | 'supportsImageInputFor'>,
	model?: string,
): string | undefined {
	if (!resolveProviderCapabilities(provider).supportsToolResultImages) {
		return `The ${provider.id} provider cannot return images in tool results, so the model would never see a screenshot. Use a provider that can return images in tool results for computer use.`
	}
	// The driver can carry the image; the model behind it may still not read one.
	// It would act on a screen it never saw, and the first screenshot would make
	// the provider refuse every later request in the conversation.
	if (model !== undefined && !modelReadsImages(provider, model)) {
		return `The model ${model} cannot read images, so it would never see a screenshot. Use a model that reads images for computer use.`
	}
	return undefined
}

/**
 * Terminal applications, by the process name a host reports in
 * `WindowInfo.app` (on Windows without `.exe`). Keys are not typed into these.
 */
export const TERMINAL_APPS =
	/^(WindowsTerminal|OpenConsole|conhost|cmd|powershell|pwsh|wsl|mintty|wezterm(-gui)?|alacritty|Hyper|Tabby|kitty|ConEmu(64)?|putty|Terminal|iTerm2?|gnome-terminal(-server)?|konsole|xterm|xfce4-terminal|tilix|terminator|foot|ghostty|Warp|cmux|rio)$/i

/**
 * Remote-desktop and screen-sharing clients, by process name. Keys typed into
 * one of these go to another computer the tool cannot see, so none are sent.
 */
export const REMOTE_DESKTOP_APPS =
	/^(mstsc|msrdc|msrdcw|vmconnect|vmrc|anydesk|teamviewer|teamviewer_desktop|rustdesk|parsecd|parsec|screenconnect(\.windowsclient)?|connectwisecontrol|splashtop(remote)?|vncviewer|tvnviewer|realvnc-viewer|remotedesktopmanager|remmina|rdesktop|xfreerdp|wlfreerdp|jump desktop|microsoft remote desktop|windows app)$/i

/**
 * More remote-desktop and screen-sharing clients by the name macOS shows for them, which a live voice
 * session refuses keys, text and system shortcuts for as well.
 */
const LIVE_REMOTE_DESKTOP_APPS =
	/^(screen sharing|remote desktop|vnc viewer|realvnc viewer|tigervnc viewer|splashtop (business|personal)|teamviewer quicksupport)$/i

function liveRemoteDesktop(app: string): boolean {
	return appIs(REMOTE_DESKTOP_APPS, app) || appIs(LIVE_REMOTE_DESKTOP_APPS, app)
}

/**
 * Browser windows, by the process name a host reports in `WindowInfo.app` (on
 * Windows without `.exe`). The tool only looks at these: a page is worked
 * through the browser tool.
 */
const BROWSER_APPS =
	/^(chrome|google-chrome(-stable|-beta|-unstable|-canary|-dev)?|chromium(-browser)?|msedge|microsoft-edge(-stable|-beta|-dev)?|firefox(-esr|-bin)?|brave(-browser)?|opera|vivaldi(-stable)?|arc-browser|safari|librewolf|waterfox|zen-browser|navigator|tor browser|iexplore|duckduckgo|yandex-?browser|thorium|zen|comet|chatgpt-atlas|sigmaos|dia|atlas|orion)$/i

/**
 * A browser named by an ordinary word, matched only as a host displays it: as a lower-case process
 * name it is too generic.
 */
const BROWSER_DISPLAY_NAMES = /^Arc$/

/**
 * Editors, development environments and programs that run scripts, by process name. Like a terminal,
 * the tool may click in these but does not type or press keys in them: the
 * shell and the edit tools do that work without a screen.
 */
export const IDE_APPS =
	/^(code(-insiders|-oss)?|visual-studio-code(-insiders)?|intellij-idea(-ce)?|cursor|windsurf|zed|devenv|idea(64)?|pycharm(64)?|webstorm(64)?|goland(64)?|clion(64)?|rider(64)?|phpstorm(64)?|rubymine(64)?|datagrip(64)?|studio64|android-studio|jetbrains-[a-z-]+|sublime_text|subl|atom-editor|eclipse|netbeans(64)?|xcode|nova-editor|vscodium|codium|kate|gedit|vim|gvim|nvim-qt|emacs|lapce|jetbrains-fleet|kiro|trae(-cn)?|antigravity(-ide)?|rustrover(64)?|macvim|neovide|zed-preview|script-editor|automator|shortcuts|autohotkey(u)?(32|64)?|regedit)$/i

/**
 * Editors without a terminal of their own: a live voice session can type in them. A console that one of
 * them holds cannot be told from its editor, so it is typed into like the rest: Xcode's debugger console,
 * or a terminal panel that a Sublime Text package adds.
 */
const PLAIN_EDITOR_APPS = /^(xcode|sublime_text|subl|gedit|script-editor|automator|shortcuts)$/i

/**
 * Editors whose built-in terminal names itself in the accessibility tree, so that a live voice session
 * can type in the editor and still never in the terminal. In every other editor it types nothing.
 */
const TERMINAL_EDITOR_APPS =
	/^(code(-(insiders|oss))?|visual-studio-code(-insiders)?|cursor|windsurf|vscodium|codium|atom(-editor)?|kiro|trae(-cn)?|antigravity(-ide)?)$/i

/** How far the tool works in an application: only looks, looks and clicks, or everything. */
export type AppTier = 'view' | 'click' | 'full'

/** The tier of an application by the name a host reports for its window. */
export function appTier(app: string): AppTier {
	if (appIs(BROWSER_APPS, app) || appIs(BROWSER_DISPLAY_NAMES, app)) return 'view'
	if (appIs(TERMINAL_APPS, app) || appIs(IDE_APPS, app)) return 'click'
	return 'full'
}

/**
 * Whether an application name matches a family pattern. Hosts name a window's
 * application differently: a process name on Windows and Linux (`msedge`,
 * `sublime_text`), the display name on macOS (`Microsoft Edge`, `Sublime Text`).
 * The name is tried as given and with each run of separators joined into one `-`
 * and into one `_` (`Code - Insiders` is `Code-Insiders`).
 */
export function appIs(pattern: RegExp, app: string): boolean {
	const name = app
		.trim()
		.replace(/\.exe$/i, '')
		.replace(/^.*[\\/]/, '')
	return (
		pattern.test(name) ||
		pattern.test(name.replace(/[\s-]+/g, '-')) ||
		pattern.test(name.replace(/[\s_]+/g, '_'))
	)
}

/** Keys that only move a page: allowed in a view-only application. */
const SCROLL_KEYS = /^(page_?up|page_?down|home|end|arrow_?(up|down|left|right)|up|down|space)$/i
export const keyParts = (keys: string) => keys.split(/[\s+]+/).filter(Boolean)

export function onlyScrollKeys(keys: unknown): boolean {
	if (typeof keys !== 'string') return false
	const parts = keyParts(keys)
	return parts.length > 0 && parts.every((part) => SCROLL_KEYS.test(part))
}

/**
 * Whether a live voice session may send `keys` (`return`, `command+t`) to an application, by the
 * name the host reports for the window that has the keyboard. Never a denied application, a terminal or
 * a remote-desktop client, and an editor only with `terminalChecked`. In a browser only keys that move the
 * page, unless the browser windows setting lets computer use act there.
 */
export function liveKeyAllowed(
	app: string,
	keys: string,
	options: {
		readonly deniedApps?: readonly string[]
		readonly browserWindows: BrowserWindowsSetting
		/**
		 * The caller sends nothing to an app that `liveEditorMayHoldTerminal` names while the terminal
		 * inside it has the keyboard, or while that is not known. Editors without a terminal, and those,
		 * are then allowed. Without it every editor is refused, as for the `key` action.
		 */
		readonly terminalChecked?: boolean
	},
): boolean {
	const key = deniedAppKey(app)
	if (!key || (options.deniedApps ?? []).some((denied) => deniedAppKey(denied) === key))
		return false
	if (liveRemoteDesktop(app)) return false
	const tier = appTier(app)
	if (tier === 'click')
		return (
			options.terminalChecked === true &&
			(appIs(PLAIN_EDITOR_APPS, app) || liveEditorMayHoldTerminal(app))
		)
	return tier === 'full' || options.browserWindows === 'act' || onlyScrollKeys(keys)
}

/** Whether an app is an editor with a terminal inside, for which `terminalChecked` has to hold. */
export function liveEditorMayHoldTerminal(app: string): boolean {
	return appIs(TERMINAL_EDITOR_APPS, app)
}

/**
 * Whether a live voice session may send a named system shortcut, such as the one for the next desktop,
 * while an application has the keyboard: not a denied one, and not a remote-desktop client, which would
 * pass the shortcut on to the other computer.
 */
export function liveShortcutAllowed(app: string, deniedApps: readonly string[] = []): boolean {
	return liveWheelAllowed(app, deniedApps) && !liveRemoteDesktop(app)
}

/** Whether a live voice session may send a wheel input to an application: any but a denied one. */
export function liveWheelAllowed(app: string, deniedApps: readonly string[] = []): boolean {
	const key = deniedAppKey(app)
	return key !== '' && !deniedApps.some((denied) => deniedAppKey(denied) === key)
}
