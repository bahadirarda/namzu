import type { ProjectRef } from './overview.js'

/**
 * The Overview's first turn: when a project's Overview is made, the engine runs one short turn of
 * its own before the person types. It looks at the folder, greets, says what the Overview can do and
 * asks what to start with. The app starts it with this sentinel as the prompt, the way it starts a
 * turn for a finished background command: no message of the person's is drawn, and the words the
 * model reads are written here.
 */
export const OVERVIEW_FIRST_TURN_PREFIX = '\u0001overview-first-turn'

/**
 * The only tools the first turn offers. Looking at the folder and one memory note: no tool that
 * starts a thread, edits a file or runs a command is on this list, so none can be called, whatever
 * the model tries. It is a removal from the turn's tool list, not a rule in the prompt.
 */
export const OVERVIEW_FIRST_TURN_TOOLS: readonly string[] = [
	'read',
	'glob',
	'grep',
	'ls',
	'save_memory',
]

/** The first turn is short and cheap: it names an effort level only a model that has one can take. */
export const OVERVIEW_FIRST_TURN_EFFORT = 'low'

export type OverviewFirstTurnGate =
	| { readonly ok: true; readonly project: ProjectRef }
	| { readonly ok: false; readonly reason: string }

/** Whether this conversation may run its first turn now: the Overview is on, the first turn is on, and it is one. */
export function overviewFirstTurnGate(input: {
	/** `coordinator.enabled`, read now. */
	readonly enabled: boolean
	/** `coordinator.firstTurn`, read now; on when absent. */
	readonly firstTurn: boolean | undefined
	readonly project: ProjectRef | undefined
}): OverviewFirstTurnGate {
	if (!input.enabled) return { ok: false, reason: 'The project overview is off.' }
	if (input.firstTurn === false) return { ok: false, reason: 'The first turn is off.' }
	if (input.project === undefined || input.project.id.trim().length === 0)
		return { ok: false, reason: 'This conversation is not the Overview of a project.' }
	return { ok: true, project: input.project }
}

/** What the model reads as this turn's message. Written in Namzu's own words; the person never sees it. */
export function overviewFirstTurnPrompt(project: ProjectRef): string {
	const goal = project.goal?.trim()
	return [
		`This is the opening of the Overview of the project "${project.name}". The person has not typed anything yet: write the first message yourself.`,
		...(goal ? [`What they wrote about this project: ${goal}`] : []),
		'First look at the project folder with the tools you have: list the top level, read the README if there is one, and read at most a few small files that tell you what this is. Never open a .env file, a key, a token, a credentials file or anything else that looks like a secret. If the folder is empty, there is nothing to look at.',
		'Describe only what you actually read or listed. A file you did not open is a name and nothing more: never say what it holds, or that it is empty, from its name. Read it first, or leave it out.',
		'Then write one or two short paragraphs in the language of the person’s settings. Say in a sentence what you found. Say plainly that you can take one piece of work or a whole list and run them as threads side by side, and report back as each one finishes or needs them. Mention that they can give you instructions for this project and set up scheduled tasks.',
		'Suggest up to three concrete starting points for this folder as a short list, then ask what to start with.',
		'If the folder is empty, give no starting points and no list: ask only what they want to build.',
		'In this message you have no way to start a thread, change a file or run a command, so do not offer to do any of that right now and never say you did. If you learned something lasting about the project (what it is, how it is built or run), you may save one short memory note with save_memory; skip it when there is nothing lasting.',
	].join('\n\n')
}
