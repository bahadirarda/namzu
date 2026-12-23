/**
 * What the main process is doing, so a stall line can name it: the longest stretch of work that
 * held the thread since the last look, and the calls not answered yet.
 */
export class MainActivity {
	private readonly open = new Set<{ operation: string }>()
	private longest: { operation: string; ms: number } | undefined

	/** Runs a stretch of work that holds the thread until it returns. */
	run<T>(operation: string, action: () => T): T {
		const began = performance.now()
		try {
			return action()
		} finally {
			this.held(operation, performance.now() - began)
		}
	}
	held(operation: string, ms: number): void {
		if (!this.longest || ms > this.longest.ms) this.longest = { operation, ms }
	}
	/** A call that answers later; the returned function says it did. */
	begin(operation: string): () => void {
		const call = { operation }
		this.open.add(call)
		return () => {
			this.open.delete(call)
		}
	}
	/** Forgets what was measured, naming what accounts for at least half of `late` and what is open. */
	take(late: number): { operation?: string; during: string[] } {
		const longest = this.longest
		this.longest = undefined
		return {
			...(longest && longest.ms >= late / 2 ? { operation: longest.operation } : {}),
			during: [...new Set([...this.open].map((call) => call.operation))].slice(-4),
		}
	}
}
export const mainActivity = new MainActivity()
