/**
 * Says when a tool call's arguments are complete on a wire that streams its
 * calls one after another and has no close of its own for each.
 *
 * A call is complete once a later call has begun, or once the reply has
 * finished by naming its calls (not when it ran out of room: the last call may
 * be cut off). A call whose fragments turn up again after a later call began
 * cannot be taken back, so from then on nothing more is closed early and the
 * rest is left to the end of the stream, as it was before.
 */
export interface ToolCallEnd {
	readonly index: number
	readonly id: string
}

export class ToolCallEnds {
	private readonly ids = new Map<number, string>()
	private readonly open = new Set<number>()
	private readonly closed = new Set<number>()
	private off = false

	/**
	 * The calls to close after a chunk that carried `calls` and, maybe, the
	 * reply's finish reason.
	 */
	after(
		calls: readonly { readonly index?: number; readonly id?: string }[] | undefined,
		finishReason?: string,
	): ToolCallEnd[] {
		if (this.off) return []
		let last = -1
		for (const call of calls ?? []) {
			const index = call.index
			if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
				this.off = true
				return []
			}
			if (this.closed.has(index) || index < last) {
				this.off = true
				return []
			}
			if (call.id && !this.ids.has(index)) this.ids.set(index, call.id)
			this.open.add(index)
			last = index
		}
		const done = finishReason === 'tool_calls' || finishReason === 'stop'
		const ends: ToolCallEnd[] = []
		for (const index of [...this.open].sort((a, b) => a - b)) {
			if (!done && !(index < last)) continue
			this.open.delete(index)
			this.closed.add(index)
			const id = this.ids.get(index)
			if (id !== undefined) ends.push({ index, id })
		}
		return ends
	}
}
