import { brandName } from './brand.js'
import type { StopMenuItem } from './computer-stop-menu.js'

/** The part of Electron's tray the controller drives. */
export interface TrayLike {
	setToolTip(text: string): void
	setImage(icon: unknown): void
	setContextMenu(menu: unknown): void
	popUpContextMenu(menu: unknown): void
	on(event: 'click' | 'double-click' | 'right-click', listener: () => void): unknown
	destroy(): void
}

export interface TrayHost {
	platform: NodeJS.Platform
	/** The icon to draw, or nothing when none could be found. Asked once until `refreshIcon`. */
	loadIcon(): Promise<unknown | undefined>
	makeTray(icon: unknown): TrayLike
	menu(template: StopMenuItem[]): unknown
	/** Brings a window forward, making one when none is open. */
	open(): void
	/** Starts a new conversation in a window, making one when none is open; its row shows only then. */
	newConversation?(): void
	/** Shows the Quick Entry box; its row shows only when there is one. */
	quickEntry?(): void
	/** Quits the way the application menu does. */
	quit(): void
	record(error: unknown): void
	/** The tooltip: `Namzu`, or `Namzu (test: <folder>)` on a test profile. */
	title?: string
}

/**
 * The tray icon and its menu (conversations, Open, New conversation, Quick Entry, Quit). While the icon is up the app keeps running when its last
 * window closes; when it could not be drawn, closing still quits, so the app never runs with nothing
 * on screen to bring it back.
 */
export class TrayController {
	private tray: TrayLike | undefined
	private failure: string | undefined
	private chain: Promise<void> = Promise.resolve()
	private icon: Promise<unknown | undefined> | undefined
	private stops: StopMenuItem[] = []
	private conversations: StopMenuItem[] = []
	private menu: unknown

	constructor(private readonly host: TrayHost) {}

	/** Whether the icon is up, so closing the last window leaves the app running. */
	shown(): boolean {
		return this.tray !== undefined
	}

	problem(): string | undefined {
		return this.failure
	}

	/** Brings the tray in line with the wish. Calls run one after the other. */
	sync(wanted: boolean, name: string): Promise<void> {
		this.chain = this.chain.then(() => this.apply(wanted, name))
		return this.chain
	}

	/**
	 * Draws the icon again, for a system theme that changed. Namzu's icon carries no extension state, so
	 * this is the only reason it ever changes.
	 */
	refreshIcon(): Promise<void> {
		this.chain = this.chain.then(async () => {
			if (!this.tray) return
			this.icon = undefined
			try {
				const icon = await this.host.loadIcon()
				if (icon !== undefined && this.tray) this.tray.setImage(icon)
			} catch (error) {
				this.host.record(error)
			}
		})
		return this.chain
	}

	/**
	 * The "Stop computer use" entries to show above the others; none hides them. The menu is made
	 * again when they change, and the tray keeps them for an icon drawn later.
	 */
	setStops(items: StopMenuItem[]): void {
		this.stops = items
		if (this.tray) this.applyMenu(this.tray)
	}

	/** The conversation rows above the others; none hides them. Kept for an icon drawn later. */
	setConversations(items: StopMenuItem[]): void {
		this.conversations = items
		if (this.tray) this.applyMenu(this.tray)
	}

	/** Resolves once every `sync` asked so far is done. */
	settled(): Promise<void> {
		return this.chain
	}

	dispose(): void {
		this.tray?.destroy()
		this.tray = undefined
	}

	private applyMenu(tray: TrayLike): void {
		this.menu = this.host.menu([
			...(this.stops.length > 0 ? [...this.stops, { type: 'separator' as const }] : []),
			...(this.conversations.length > 0
				? [...this.conversations, { type: 'separator' as const }]
				: []),
			{ label: `Open ${brandName()}`, click: () => this.host.open() },
			...(this.host.newConversation
				? [{ label: 'New conversation', click: () => this.host.newConversation?.() }]
				: []),
			...(this.host.quickEntry
				? [{ label: 'Quick Entry', click: () => this.host.quickEntry?.() }]
				: []),
			{ type: 'separator' },
			{ label: `Quit ${brandName()}`, click: () => this.host.quit() },
		])
		if (this.host.platform !== 'darwin') tray.setContextMenu(this.menu)
	}

	private async apply(wanted: boolean, name: string): Promise<void> {
		if (!wanted) {
			this.dispose()
			this.failure = undefined
			return
		}
		if (this.tray) return
		try {
			this.icon ??= this.host.loadIcon()
			const icon = await this.icon
			if (icon === undefined) {
				this.icon = undefined
				this.failure = `Namzu could not find its icon for the ${name.toLowerCase()}, so closing the window still quits.`
				return
			}
			const tray = this.host.makeTray(icon)
			tray.setToolTip(this.host.title ?? brandName())
			// A context menu set on the macOS icon consumes its click events, so there it is popped up.
			if (this.host.platform === 'darwin')
				tray.on('right-click', () => tray.popUpContextMenu(this.menu))
			this.applyMenu(tray)
			tray.on('click', () => this.host.open())
			tray.on('double-click', () => this.host.open())
			this.tray = tray
			this.failure = undefined
		} catch (error) {
			this.host.record(error)
			this.failure = `Namzu could not add its icon to the ${name.toLowerCase()}, so closing the window still quits.`
		}
	}
}
