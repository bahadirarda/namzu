/**
 * The person's own `!` command for a host application: run where the terminal would run it, in the
 * person's shell, stopped the same way, and answered as the same record the terminal keeps. It
 * starts no turn by itself: the host sends the record as the conversation's next message.
 */

import type { PersonShell } from '../tui/shell-snapshot.js'

export interface DesktopShellRun {
	/** The command and its output, as the conversation keeps them. */
	readonly record: string
	/** The person stopped it. */
	readonly interrupted: boolean
}

export interface DesktopShell {
	run(input: {
		readonly command: string
		readonly runId: string
		/** Where it runs; asked once the run can already be stopped. */
		readonly folder: () => Promise<string>
	}): Promise<DesktopShellRun>
	stop(runId: string): void
	/** Stops every command still running, as leaving the terminal does. */
	close(): void
}

export function createDesktopShell(): DesktopShell {
	const running = new Map<string, AbortController>()
	let personShell: PersonShell | undefined
	let forget: (() => void) | undefined
	return {
		async run({ command, runId, folder }) {
			if (running.has(runId)) throw new Error('This command is already running.')
			const stopper = new AbortController()
			running.set(runId, stopper)
			try {
				const cwd = await folder()
				// Read at the first command: the terminal's shell is no part of starting the host.
				const [{ runShellEscape, shellEscapeRecord }, snapshot] = await Promise.all([
					import('../tui/shell-escape.js'),
					import('../tui/shell-snapshot.js'),
				])
				personShell ??= snapshot.createPersonShell()
				forget = snapshot.removePersonShellSnapshot
				const result = stopper.signal.aborted
					? {
							output: '',
							exitCode: null,
							timedOut: false,
							truncated: false,
							durationMs: 0,
							interrupted: true,
						}
					: await runShellEscape(command, { cwd, signal: stopper.signal, personShell })
				return {
					record: shellEscapeRecord(command, result),
					interrupted: result.interrupted === true,
				}
			} finally {
				running.delete(runId)
			}
		},
		stop(runId) {
			running.get(runId)?.abort()
		},
		close() {
			for (const stopper of running.values()) stopper.abort()
			forget?.()
		},
	}
}
