import { StepStopped } from '../../../provider/step-stopped.js'
import type { ComputerUseTool } from '../../../tools/builtins/computer-use.js'
import type { TokenUsage } from '../../../types/common/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	StreamChunk,
} from '../../../types/provider/index.js'
import type { ToolCallOutcome } from '../executor.js'
import type { ComputerCommandOptions, ComputerPointResolver } from './computer-command.js'
import { type ComputerTail, computerLineReader } from './computer-line.js'

interface Pending {
	tail: ComputerTail
	usage: TokenUsage
	readonly stop: AbortController
	readonly it: AsyncIterator<StreamChunk>
	readonly provider: LLMProvider
	readonly model: string
	readonly prefix: string
}

/**
 * Retains one iterator, scoped to one user turn. Pulling stops at every
 * newline until review, delivery and the post-action observation settle.
 * Nothing here has authority to execute a tool.
 */
export class ComputerContinuation {
	private pending?: Pending
	private ready = false
	private count = 0
	private owner?: unknown
	private pointOwner?: unknown
	resolvePoint?: ComputerPointResolver
	commandOptions?: ComputerCommandOptions

	hold(pending: Pending) {
		this.discard()
		this.pending = pending
		this.count = 1
	}

	acknowledge(results: readonly ToolCallOutcome[], tool: unknown, owner: unknown) {
		const p = this.pending
		const receipt = results[0]
		this.resolvePoint = undefined
		if (
			results.length !== 1 ||
			!receipt ||
			receipt.toolName !== 'computer_use' ||
			receipt.isError ||
			receipt.notRun ||
			receipt.skipped ||
			receipt.inputFailure ||
			receipt.handoff ||
			receipt.launched
		)
			return this.discard()
		this.pointOwner = owner
		this.resolvePoint = (tool as Partial<ComputerUseTool> | undefined)?.resolveGesturePoint
		if (!p) return
		if (receipt.toolCallId !== p.tail.callId || this.count >= 8 || p.stop.signal.aborted)
			return this.discard()
		const frame = (tool as Partial<ComputerUseTool> | undefined)?.continuationFrame?.(p.tail.frame)
		if (!frame || frame === p.tail.frame || !/^s[1-9][0-9]*$/u.test(frame)) return this.discard()
		this.owner = owner
		this.ready = true
		this.pending = { ...p, tail: { ...p.tail, frame } }
	}

	/** Whether the next step of `input` by `model` reads on in the held reply. */
	holds(input: unknown, model: string): boolean {
		return this.ready && this.owner === input && this.pending?.model === model
	}

	forInput(input: unknown, tool?: unknown) {
		const profile = (tool as Partial<ComputerUseTool> | undefined)?.commandProfile
		this.commandOptions = profile ? { ...profile, now: () => performance.now() } : undefined
		if (input !== this.pointOwner) this.resolvePoint = undefined
		if (this.pending && (!this.ready || this.owner !== input)) this.discard()
		return this
	}

	resume(provider: LLMProvider, params: ChatCompletionParams, prefix?: string) {
		const p = this.pending
		if (!p) return
		const read = computerLineReader(params, prefix, p.tail, undefined, this.commandOptions)
		if (
			!read ||
			!this.ready ||
			p.provider !== provider ||
			p.prefix !== prefix ||
			p.model !== params.model ||
			p.stop.signal.aborted
		) {
			this.discard()
			return
		}
		this.ready = false
		return this.pull(p, read, params.signal)
	}

	private async *pull(
		p: Pending,
		read: NonNullable<ReturnType<typeof computerLineReader>>,
		signal?: AbortSignal,
	): AsyncGenerator<StreamChunk> {
		let buffered = p.tail.buffered
		try {
			for (;;) {
				signal?.throwIfAborted()
				const result = buffered ? { done: false, value: buffered } : await p.it.next()
				buffered = undefined
				signal?.throwIfAborted()
				if (result.done || this.pending !== p) break
				const chunk = result.value
				if (chunk.retry || chunk.fallback || chunk.error || !chunk.delta.content) break
				const line = read(chunk)
				if (line === 'wait') continue
				if (line === 'invalid' || !line.committedChars) break
				// Prompt usage belongs to the first line only. Meter the new
				// output, retaining aggregate usage for the original transport.
				const extra =
					Math.max(0, (chunk.usage?.completionTokens ?? 0) - p.usage.completionTokens) ||
					Math.ceil(line.committedChars / 4)
				p.usage = {
					...p.usage,
					completionTokens: p.usage.completionTokens + extra,
					totalTokens: p.usage.totalTokens + extra,
				}
				this.count++
				if (line.more) p.tail = line.more
				else this.discard()
				yield {
					...line.chunk,
					usage: {
						promptTokens: 0,
						completionTokens: extra,
						totalTokens: extra,
						cachedTokens: 0,
						cacheWriteTokens: 0,
					},
				}
				return
			}
			throw new Error('Computer sequence interrupted. The remaining commands were not sent.')
		} catch (error) {
			this.discard()
			throw error
		}
	}

	discard() {
		const p = this.pending
		this.pending = undefined
		this.ready = false
		this.owner = undefined
		if (!p) return
		p.stop.abort(new StepStopped(p.usage))
		try {
			void p.it.return?.().catch(() => {})
		} catch {
			// A provider cleanup failure cannot revoke an accepted receipt.
		}
	}
}
