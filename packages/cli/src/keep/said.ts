/** The lines a person is shown about kept conversations. */

/** After `--bg` or `/background` has started one. */
export function startedLines(id: string): string {
	const commands = [
		['namzu agents', 'list sessions'],
		[`namzu attach ${id}`, 'open it in this terminal'],
		[`namzu logs ${id}`, 'show recent output'],
		[`namzu stop ${id}`, 'end it'],
	] as const
	const width = Math.max(...commands.map(([command]) => command.length))
	return [
		`Backgrounded · ${id}`,
		...commands.map(([command, does]) => `  ${command.padEnd(width)}   ${does}`),
		'',
	].join('\n')
}

export function copiedLine(running: string, copy: string): string {
	return `note: conversation ${running} is already running in the background, so this started a copy as ${copy}\n`
}

/** A message for a running conversation that it did not take. */
export function notSentLine(reason: string): string {
	return `Your message was not sent: ${reason}\n`
}

/** The program went away under an attached terminal; `saved` says it can be resumed. */
export function endedLine(id: string, stopped: boolean, saved: boolean): string {
	if (stopped) return `${id} was stopped.\n`
	return `${id} ended unexpectedly.${saved ? ` namzu attach ${id} resumes the conversation.` : ''}\n`
}

export function detachedLine(id: string): string {
	return `Detached. ${id} is still running: namzu agents shows it, namzu stop ${id} ends it.\n`
}

export function otherVersionLine(
	id: string,
	cliVersion: string,
	conversationId: string | undefined,
): string {
	const then = conversationId ? `, then namzu --resume ${conversationId}` : ''
	return `${id} was started by another version of Namzu (${cliVersion}). Move it over with namzu stop ${id}${then}.\n`
}

export function restartingLine(name: string): string {
	return `Restarting ${name} on this version of Namzu so you can attach…\n`
}

/** Why this machine or these settings do not keep a conversation running, or `undefined`. */
export function keptRefusal(
	setting: boolean | undefined,
	platform: NodeJS.Platform = process.platform,
): string | undefined {
	if (platform === 'win32') return 'Keeping a conversation running is not available on Windows yet.'
	if (setting === false)
		return 'Keeping a conversation running is turned off (tui.backgroundSessions).'
	return undefined
}
