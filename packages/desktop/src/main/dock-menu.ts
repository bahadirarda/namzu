/** What the Dock menu's rows depend on. */
export interface DockMenuState {
	/** The first-run page is still to be gone through. */
	setupPending: boolean
	/** The Computer Use bar is on screen. */
	barShown: boolean
	/** Something uses this computer, or the bar has work or voice under way. */
	working: boolean
}

export interface DockMenuActions {
	continueSetup(): void
	showBar(): void
	/** Takes the bar off the screen; with work under way, stops it as well. */
	hideBar(stopping: boolean): void
	stop(): void
	settings(): void
}

/** A Dock menu row in the shape Electron's menu builder takes. */
export interface DockMenuItem {
	label: string
	enabled: boolean
	click: () => void
}

/**
 * The app's own rows in its Dock menu on macOS; the system adds its own below them, Quit among
 * them. Stop is always listed and only enabled while there is something to stop.
 */
export function dockMenuItems(state: DockMenuState, actions: DockMenuActions): DockMenuItem[] {
	const first: DockMenuItem = state.setupPending
		? { label: 'Continue setup…', enabled: true, click: () => actions.continueSetup() }
		: state.barShown
			? {
					label: state.working ? 'Stop and hide Computer Use bar' : 'Hide Computer Use bar',
					enabled: true,
					click: () => actions.hideBar(state.working),
				}
			: { label: 'Show Computer Use bar', enabled: true, click: () => actions.showBar() }
	return [
		first,
		{ label: 'Stop computer use', enabled: state.working, click: () => actions.stop() },
		{ label: 'Settings…', enabled: !state.setupPending, click: () => actions.settings() },
	]
}
