/**
 * What a shell started for a line of a reply writes around that line's output. It is an operating
 * system command sequence of a number no terminal acts on, so it draws nothing; the window reads it
 * to know which of the terminal's text is the command's.
 */

/** Which language the shell that runs a reply's line reads, and for PowerShell which edition. */
export type CommandShell = 'posix' | 'powershell' | 'powershell5'

export const COMMAND_MARK_CODE = 6973

/** The sequence's body: its number, whose it is, and which end of the output it stands at. */
export function commandMark(mark: string, edge: 'begin' | 'end'): string {
	return `${COMMAND_MARK_CODE};namzu;${mark};${edge}`
}

/** What a terminal's parser hands over for {@link commandMark}: the body past its number. */
export function commandMarkData(mark: string, edge: 'begin' | 'end'): string {
	return `namzu;${mark};${edge}`
}
