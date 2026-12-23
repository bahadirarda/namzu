/**
 * A conversation with no project works in a folder of its own, named `scratch-<day>-<six characters>`
 * inside its session folder. The Files pane shows that folder for the conversation, and a row that
 * names a file in it says "scratch" instead of the long path.
 */

const SCRATCH_FOLDER = /^(.*?[\\/]scratch-\d{4}-\d{2}-\d{2}-[0-9a-f]{6})(?:[\\/](.*))?$/

/**
 * What stands where a project's name would, for a conversation that has none. The list and the
 * message box already say this; the host gives that folder the same name.
 */
export const NO_PROJECT_NAME = 'No project'

/** The label a conversation's own folder goes by in a row. */
export const SCRATCH_LABEL = 'scratch'

/** The label the temporary folder a command reads as `$NAMZU_SCRATCH` goes by in a row. */
export const TEMP_LABEL = 'temp'

/** The heading of the Files pane for a conversation that has no project folder. */
export const CONVERSATION_FILES_HEADING = 'Files from this conversation'

/** Where the file sits in a conversation's own folder: that folder, and the path below it. */
export function splitScratchPath(path: string): { folder: string; relative: string } | undefined {
	const match = SCRATCH_FOLDER.exec(path)
	if (!match) return undefined
	return { folder: match[1] as string, relative: (match[2] ?? '').replace(/\\/g, '/') }
}

/** The path with a conversation's own folder written as `scratch`; any other path as it is. */
export function scratchLabelled(path: string): string {
	const split = splitScratchPath(path)
	if (!split) return path
	return split.relative ? `${SCRATCH_LABEL}/${split.relative}` : SCRATCH_LABEL
}

const PREFIX = 'conversation:'

/** The id the Files calls take in place of a project id, for the files of one conversation. */
export function conversationFilesId(sessionId: string): string {
	return `${PREFIX}${sessionId}`
}

/** The conversation a Files id names, or undefined for a project id. */
export function conversationOfFilesId(id: unknown): string | undefined {
	return typeof id === 'string' && id.startsWith(PREFIX) && id.length > PREFIX.length
		? id.slice(PREFIX.length)
		: undefined
}

const SCRATCH_PATH_IN_TEXT =
	/(?:[A-Za-z]:)?[^\s"'`<>|]*?[\\/]scratch-\d{4}-\d{2}-\d{2}-[0-9a-f]{6}(?=[\\/\s"'`]|$)/g
const SCRATCH_VARIABLE =
	/\$\{NAMZU_SCRATCH\}|\$NAMZU_SCRATCH\b|%NAMZU_SCRATCH%|\$env:NAMZU_SCRATCH\b/gi

/**
 * A command or a sentence as a person reads it: the conversation's own folder is shown as `scratch`
 * and the temporary folder a command reads as `$NAMZU_SCRATCH` as `temp`. The full text stays in the
 * tooltip and in what a copy button copies.
 */
export function withScratchLabel(text: string): string {
	return text.replace(SCRATCH_PATH_IN_TEXT, SCRATCH_LABEL).replace(SCRATCH_VARIABLE, TEMP_LABEL)
}
