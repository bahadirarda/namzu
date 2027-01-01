/**
 * The lines this window ran from a reply's code box, and what each has printed. Each has a terminal
 * tab of its own, whose view says how its command goes (`TerminalSession.follow`). Kept in this
 * window's memory alone: it stays while the person moves between conversations and is gone with the
 * window.
 */

/** The runs kept; the oldest that has ended goes first. */
const KEPT_RUNS = 200

/** What the terminal says about a command as it goes. */
export interface CommandProgress {
	running?: boolean
	/** The command's output so far, as plain text. */
	output?: string
	/** The terminal's tab has been closed: there is nothing left to open. */
	closed?: true
	/** The terminal went away before the command said it had finished. */
	lost?: true
}

export interface CommandRun extends CommandProgress {
	/** The conversation the run was started in. */
	conversation: string
	tabId: string
	running: boolean
	output: string
}

export class CommandRuns {
	private readonly runs = new Map<string, CommandRun>()
	private readonly listeners = new Set<() => void>()
	private version = 0

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** Changes with every change, for a view to draw again. */
	snapshot = (): number => this.version

	get(key: string): CommandRun | undefined {
		return this.runs.get(key)
	}

	/** Whether a command run in this conversation has not ended. */
	busy(conversation: string): boolean {
		for (const run of this.runs.values())
			if (run.running && run.conversation === conversation) return true
		return false
	}

	/**
	 * A command has been started for the block `key`; what that block ran before is dropped. Answers
	 * how its progress is told.
	 */
	start(
		key: string,
		from: { conversation: string; tabId: string },
	): (progress: CommandProgress) => void {
		const run: CommandRun = { ...from, running: true, output: '' }
		this.runs.delete(key)
		this.runs.set(key, run)
		for (const [old, kept] of this.runs) {
			if (this.runs.size <= KEPT_RUNS) break
			if (!kept.running) this.runs.delete(old)
		}
		this.changed()
		return (progress) => {
			const now = this.runs.get(key)
			// An earlier run of the same block says nothing of the one that replaced it.
			if (now?.tabId !== from.tabId) return
			if (
				Object.entries(progress).every(([name, value]) => now[name as keyof CommandRun] === value)
			)
				return
			this.runs.set(key, { ...now, ...progress })
			this.changed()
		}
	}

	private changed(): void {
		this.version++
		for (const listener of [...this.listeners]) listener()
	}
}

/** The runs of this window. */
export const commandRuns = new CommandRuns()
