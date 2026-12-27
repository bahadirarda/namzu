/** One computer-use run that is going on now, as the menus list it. */
export interface ComputerRun {
	sessionId: string
	/** The application Namzu is working in, or "your computer". */
	app: string
}

/** A menu entry in the shape Electron's menu builder takes. */
export interface StopMenuItem {
	label?: string
	type?: 'separator'
	click?: () => void
	enabled?: boolean
	submenu?: StopMenuItem[]
}

export const STOP_ONE_LABEL = 'Stop computer use'
export const STOP_ALL_LABEL = 'Stop all computer use'

/**
 * The "Stop computer use" entries for the tray and the app menu. Nothing while no run is going on;
 * one entry for one run; one entry per run (named by the application, numbered when two share a
 * name) plus "Stop all computer use" for several.
 */
export function computerStopItems(
	runs: readonly ComputerRun[],
	stop: (sessionId: string) => void,
): StopMenuItem[] {
	const first = runs[0]
	if (!first) return []
	if (runs.length === 1) return [{ label: STOP_ONE_LABEL, click: () => stop(first.sessionId) }]
	const seen = new Map<string, number>()
	const total = new Map<string, number>()
	for (const run of runs) total.set(run.app, (total.get(run.app) ?? 0) + 1)
	const items: StopMenuItem[] = runs.map((run) => {
		const n = (seen.get(run.app) ?? 0) + 1
		seen.set(run.app, n)
		const suffix = (total.get(run.app) ?? 1) > 1 ? ` (${n})` : ''
		return {
			label: `${STOP_ONE_LABEL} in ${run.app}${suffix}`,
			click: () => stop(run.sessionId),
		}
	})
	items.push({
		label: STOP_ALL_LABEL,
		click: () => {
			for (const run of runs) stop(run.sessionId)
		},
	})
	return items
}
