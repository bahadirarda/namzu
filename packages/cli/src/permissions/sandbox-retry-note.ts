/**
 * The question put after a command failed inside the sandbox for a sandbox
 * reason: run that same command once, outside it. Shared by the terminal
 * overlay and the Desktop card so both say the same thing.
 *
 * The reason is read from the error text the command printed, and a command
 * can print any text, so the question says what the text looks like and who
 * wrote it rather than stating the cause as a fact.
 */
export function sandboxRetryNote(kind: 'network-cut' | 'denial'): string {
	const why =
		kind === 'network-cut'
			? 'the sandbox has no network'
			: 'the sandbox refused something it tried to do'
	return `Run outside the sandbox: this command failed inside it, and its error text looks like ${why}. That text comes from the command itself, so check the command before you answer. Yes runs the same command once on this machine, with its network and files. Asked every time; no earlier answer covers it.`
}
