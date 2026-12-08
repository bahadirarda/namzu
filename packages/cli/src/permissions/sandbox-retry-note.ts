/**
 * The question put after a command failed inside the sandbox for a sandbox
 * reason: run that same command once, outside it. Shared by the terminal
 * overlay and the Desktop card so both say the same thing.
 */
export function sandboxRetryNote(kind: 'network-cut' | 'denial'): string {
	const why =
		kind === 'network-cut'
			? 'the sandbox has no network'
			: 'the sandbox refused something it tried to do'
	return `Run outside the sandbox: this command just failed inside it because ${why}. Yes runs the same command once on this machine, with its network and files. Asked every time; no earlier answer covers it.`
}
