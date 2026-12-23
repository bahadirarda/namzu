import {
	type ComputerAllowedApp,
	type ComputerAppsView,
	WHOLE_SCREEN,
	appKey,
	appLabel,
} from '../shared/computer-protocol.js'
import type { PermissionView } from '../shared/protocol.js'

/** The tool the agent drives the computer with. */
export const COMPUTER_TOOL = 'computer_use'
/** The agent's question that an application needs the real keyboard and mouse for a moment. */
export const SCREEN_MOMENT_TOOL = 'screen_moment'
/** The agent's question whether it may click and type in the person's own browser window. */
export const BROWSER_WINDOW_TOOL = 'browser_window'

type Call = PermissionView['calls'][number]

/** What Desktop does with a request that holds computer actions. */
export type ComputerDecision =
	/** Every action is in an application this conversation allowed: answer yes without a card. */
	| { kind: 'allow' }
	/** Some application has not been allowed: ask once about it, not about each action. */
	| { kind: 'ask-app'; apps: string[]; browser?: true; look?: true }
	/** Draw the ordinary card: the request holds something these grants do not cover. */
	| { kind: 'ask' }

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

/** What was chosen for every conversation, read as it stands now. */
export interface AlwaysAllowed {
	get(app: string): ComputerAllowedApp | undefined
	remove(app: string): ComputerAllowedApp | undefined
}

/**
 * The applications one conversation may drive. A yes lasts for the conversation (it is held by the
 * conversation, so it ends with it), or for every conversation where the person chose "Always
 * allow", and the person can take either back. What the agent marks as
 * something it asks about every time, and an action that closes, deletes, sends or submits, are never
 * covered: they keep their own card.
 */
export class ComputerGrants {
	private readonly granted = new Map<string, string>()
	private readonly used = new Map<string, string>()
	/** Browsers the person allowed to be clicked and typed in, by the card that says so. */
	private readonly browsers = new Set<string>()
	/** Applications allowed by a card that said the screen is looked at as well. */
	private readonly seen = new Set<string>()

	/** `ownApps` names this application's own windows: the agent is never allowed to approve itself. */
	constructor(
		private readonly ownApps: () => readonly string[],
		private readonly always?: AlwaysAllowed,
	) {}

	private mayUse(app: string): boolean {
		return this.granted.has(appKey(app)) || this.always?.get(app) !== undefined
	}

	private maySee(app: string): boolean {
		return this.seen.has(appKey(app)) || this.always?.get(app)?.look === true
	}

	own(app: string): boolean {
		const key = appKey(app)
		return this.ownApps().some((name) => appKey(name) === key)
	}

	/** The application an action works on, or the screen as a whole when the host could not tell. */
	private appsOf(call: Call): string[] {
		const listed = (call.computer?.apps ?? []).map((app) => app.trim()).filter(Boolean)
		if (listed.length > 0) return listed
		const app = call.computer?.app?.trim()
		return [app ? app : WHOLE_SCREEN]
	}

	/** The bar's explicit grant covers only its computer tools. It never
	 * becomes a stored app grant or authorizes Namzu to control itself. */
	coversFullAccess(calls: readonly Call[]): boolean {
		return (
			calls.length > 0 &&
			calls.every((call) => {
				if (call.personOnly || !record(call.input)) return false
				if (call.name === SCREEN_MOMENT_TOOL || call.name === BROWSER_WINDOW_TOOL) {
					const app = call.input.app
					return typeof app === 'string' && !!app.trim() && !this.own(app)
				}
				if (call.name === COMPUTER_TOOL) {
					if (typeof call.input.type !== 'string' || !call.input.type) return false
				} else if (call.name !== 'computer_task' || typeof call.input.goal !== 'string')
					return false
				return !this.appsOf(call).some((app) => this.own(app))
			})
		)
	}

	decide(calls: readonly Call[]): ComputerDecision {
		if (calls.length === 0) return { kind: 'ask' }
		const missing = new Map<string, string>()
		// Browsers the engine itself will put its question about: asked once, in the browser's words.
		const missingBrowsers = new Map<string, string>()
		let look = false
		for (const call of calls) {
			if (call.name === SCREEN_MOMENT_TOOL) {
				const raw = record(call.input) ? call.input.app : undefined
				const app = typeof raw === 'string' && raw.trim() ? raw.trim() : WHOLE_SCREEN
				if (this.own(app) || !this.granted.has(appKey(app))) return { kind: 'ask' }
				continue
			}
			if (call.name !== COMPUTER_TOOL) return { kind: 'ask' }
			// It works on more than it can be asked about by name.
			if (call.computer?.incomplete) return { kind: 'ask' }
			// Asked only because the engine holds no yes to seeing the screen. A yes to one
			// application never becomes that yes (see `screenOnce`), so it covers what stays inside
			// the application; the list of windows and the whole display keep their own question.
			const unseen = call.firstLook === true
			const inside = unseen && !call.computer?.wide && !call.computer?.browserAsk?.length
			// At a window the call itself names, one question covers seeing and using it.
			const first = inside && call.computer?.named === true
			// The agent said to ask every time, or the action itself closes, deletes, sends or
			// submits: the person answers for that one.
			if ((call.alwaysAsk === true && !unseen) || call.computer?.consequence) return { kind: 'ask' }
			if (unseen && !inside) return { kind: 'ask' }
			// A batch can act in several applications; each needs its own yes.
			const browserAsk = new Set((call.computer?.browserAsk ?? []).map(appKey))
			for (const app of this.appsOf(call)) {
				// Namzu's own window is not an application it may be allowed into: a click there
				// could answer its own question.
				if (this.own(app) || (unseen && app === WHOLE_SCREEN)) return { kind: 'ask' }
				if (browserAsk.has(appKey(app))) {
					// An acting call the engine will ask about needs the browser's own yes; the plain
					// yes that a look was given does not cover clicking and typing.
					if (!this.browserAllowed(app)) missingBrowsers.set(appKey(app), appLabel(app))
					continue
				}
				// A look is covered only where the card for this application said it would be.
				if (this.mayUse(app) && (!unseen || this.maySee(app))) continue
				// Which application a step that names no window will reach is a guess.
				if (unseen && !first) return { kind: 'ask' }
				if (first) look = true
				missing.set(appKey(app), appLabel(app))
			}
		}
		if (missing.size > 0)
			return {
				kind: 'ask-app',
				apps: [...missing.values()],
				...(look ? { look: true as const } : {}),
			}
		// One card per browser: the ordinary application card is not drawn for it as well.
		if (missingBrowsers.size > 0)
			return { kind: 'ask-app', apps: [...missingBrowsers.values()], browser: true }
		return { kind: 'allow' }
	}

	/**
	 * The person allowed these applications for the conversation. `browser` marks that the card they
	 * answered was the browser's (click and type in it), which also answers the engine's own
	 * browser question for it.
	 */
	grant(apps: readonly string[], options: { browser?: boolean; look?: boolean } = {}): void {
		for (const app of apps) {
			this.granted.set(appKey(app), appLabel(app))
			this.used.set(appKey(app), appLabel(app))
			if (options.browser) this.browsers.add(appKey(app))
			if (options.look) this.seen.add(appKey(app))
		}
	}

	/** Whether the person already said yes to clicking and typing in this browser. */
	browserAllowed(app: string): boolean {
		return this.browsers.has(appKey(app)) || this.browserAlways(app)
	}

	/** Whether they said it for every window of it, in every conversation. */
	browserAlways(app: string): boolean {
		return this.always?.get(app)?.browser === true
	}

	/** The person took an application back, here and for good. Returns whether it was allowed. */
	revoke(app: string): boolean {
		this.browsers.delete(appKey(app))
		this.seen.delete(appKey(app))
		const here = this.granted.delete(appKey(app))
		return this.always?.remove(app) !== undefined || here
	}

	/** Whether computer steps look no further than applications already allowed to be seen. */
	withinSeen(calls: readonly Call[]): boolean {
		const steps = calls.filter((call) => call.name === COMPUTER_TOOL)
		return (
			steps.length > 0 &&
			steps.every(
				(call) => !call.computer?.wide && this.appsOf(call).every((app) => this.maySee(app)),
			)
		)
	}

	/** Whether a yes to an ordinary card also lets Namzu look at the screen from now on. */
	sharesScreen(calls: readonly Call[]): boolean {
		return (
			!this.withinSeen(calls) &&
			calls.some(
				(call) =>
					call.firstLook === true || (call.alwaysAsk === true && call.name === COMPUTER_TOOL),
			)
		)
	}

	/** Work was done in this application, allowed or not. Returns whether it is new to the list. */
	markUsed(app: string): boolean {
		const key = appKey(app)
		if (this.used.has(key) || this.own(app)) return false
		this.used.set(key, appLabel(app))
		return true
	}

	has(app: string): boolean {
		return this.mayUse(app)
	}

	view(): ComputerAppsView {
		const granted = new Map(this.granted)
		// An application used here under "Always allow" is allowed here, and can be taken back here.
		for (const [key, name] of this.used)
			if (this.always?.get(name) !== undefined) granted.set(key, name)
		const always = [...granted.values()].filter((name) => this.always?.get(name) !== undefined)
		return {
			granted: [...granted.values()],
			used: [...this.used.values()],
			...(always.length ? { always } : {}),
		}
	}
}
