/**
 * The record of a command the person ran with "!", as the engine writes it and the conversation
 * keeps it (the command line's `shellEscapeRecord`): the command, what it printed and how it ended.
 * A record with the command alone is one still running, which only this window draws; the same form
 * stands for a command in the box's history.
 */

export interface ShellRecord {
	command: string
	output: string
	/** "exit 0", "stopped", "killed after 5s", with " · output cut"; absent while it runs. */
	state?: string
}

const FINISHED =
	/^<shell-input>([\s\S]*)<\/shell-input>\n<shell-output>([\s\S]*)<\/shell-output>\n<shell-exit>([^\n]*)<\/shell-exit>$/u
const RUNNING = /^<shell-input>([\s\S]*)<\/shell-input>$/u

/** A tag inside the command or its output is written with a backslash, so it cannot close one. */
const restore = (text: string) => text.replace(/<\\(\s*\/?\s*shell-)/giu, '<$1')
const defuse = (text: string) => text.replace(/<(\s*\/?\s*shell-)/giu, '<\\$1')

/** The parts of a command's record, or `undefined` when the text is an ordinary message. */
export function readShellRecord(text: string): ShellRecord | undefined {
	const finished = FINISHED.exec(text)
	if (finished) {
		const [, command = '', output = '', state = ''] = finished
		return { command: restore(command), output: restore(output), state }
	}
	const running = RUNNING.exec(text)
	return running ? { command: restore(running[1] ?? ''), output: '' } : undefined
}

export function runningShellRecord(command: string): string {
	return `<shell-input>${defuse(command)}</shell-input>`
}

/** A message on one line, where it stands for itself: a command as it was typed. */
export function shellLine(text: string): string {
	const record = readShellRecord(text)
	return record ? `! ${record.command}` : text
}
