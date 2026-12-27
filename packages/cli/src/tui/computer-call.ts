import type { ComputerUseTool } from '@namzu/sdk'

/** What a review card says about a computer call before it runs, or undefined when nothing. */
export async function describeComputerCall(
	tool: Pick<ComputerUseTool, 'appsOf' | 'consequence' | 'looksBeyondWindows'>,
	input: unknown,
) {
	// What the call does is told from the call itself, also when the applications cannot be read.
	const apps = await tool.appsOf(input).catch((): string[] => [])
	const app = apps[0]
	const said = tool.consequence(input)
	// Kept to what a card carries: one too long to carry would be read as no consequence at all.
	const consequence = said && said.length > 300 ? `${said.slice(0, 299)}…` : said
	// Every step says which window it works on, so the application is not a guess from whatever
	// is in front: not a list of windows, not a picture of the whole display.
	const shape = input as { type?: unknown; actions?: unknown } | null
	const steps: readonly unknown[] =
		shape?.type === 'batch' && Array.isArray(shape.actions) ? shape.actions : [input]
	const named =
		app !== undefined &&
		steps.every((step) => {
			const one = step as { type?: unknown; window_id?: unknown } | null
			return typeof one?.window_id === 'string' || one?.type === 'focus_window_by_title'
		})
	const wide = tool.looksBeyondWindows(input)
	return app || consequence || wide
		? {
				...(app ? { app } : {}),
				...(apps.length > 1 ? { apps } : {}),
				...(consequence ? { consequence } : {}),
				...(named ? { named: true as const } : {}),
				...(wide ? { wide: true as const } : {}),
			}
		: undefined
}
