import type { ChatCompletionParams, StreamChunk } from '../../../types/provider/index.js'
import { generateToolCallId } from '../../../utils/id.js'
import { parseComputerCommand } from './computer-command.js'

/** Only the first model text item can speak the bar's per-turn protocol.
 * A newline commits one observation boundary. Neither a trailing snapshot
 * nor a second proposed operation can revise an already committed action. */
export function computerLineReader(params: ChatCompletionParams, prefix?: string) {
	if (
		!prefix ||
		!/^@cu-[a-f0-9]{8,32}$/u.test(prefix) ||
		params.responseFormat ||
		params.tools?.length !== 1 ||
		params.tools[0]?.function.name !== 'computer_use' ||
		params.toolChoice === 'none' ||
		(typeof params.toolChoice === 'object' && params.toolChoice.function.name !== 'computer_use')
	)
		return
	const marker = `${prefix} `
	let pending = ''
	let part: string | undefined
	let passed = false
	return (
		chunk: StreamChunk,
	): 'wait' | 'invalid' | { chunk: StreamChunk; committedChars?: number } => {
		if (passed) return { chunk }
		const { delta } = chunk
		if (
			delta.toolCalls?.length ||
			delta.toolCallEnd ||
			delta.contentOrigin ||
			delta.textPart?.phase === 'commentary' ||
			(delta.reasoning && delta.content) ||
			delta.hostedTool ||
			delta.citation ||
			chunk.replayState !== undefined ||
			chunk.textParts ||
			chunk.refusal ||
			chunk.finishReason === 'length' ||
			chunk.finishReason === 'content_filter'
		) {
			passed = true
			return pending || delta.content?.startsWith(marker) ? 'invalid' : { chunk }
		}
		if (!delta.content) return pending && chunk.finishReason ? 'invalid' : { chunk }
		const identity = JSON.stringify([chunk.id, delta.textPart?.id, delta.textPart?.phase])
		if (part !== undefined && part !== identity) return 'invalid'
		part = identity
		const content = pending + delta.content
		if (!content.startsWith(marker) && !marker.startsWith(content)) {
			passed = true
			return { chunk: pending ? { ...chunk, delta: { ...delta, content } } : chunk }
		}
		const end = content.indexOf('\n')
		if (end < 0) {
			if (chunk.finishReason || content.length > marker.length + 4001) return 'invalid'
			pending = content
			return 'wait'
		}
		const action = parseComputerCommand(content.slice(marker.length, end).replace(/\r$/u, ''))
		if (!action) return 'invalid'
		const id = generateToolCallId()
		return {
			committedChars: content.length,
			chunk: {
				id: chunk.id,
				delta: {
					toolCalls: [
						{
							index: 0,
							id,
							type: 'function',
							function: { name: 'computer_use', arguments: JSON.stringify(action) },
						},
					],
					toolCallEnd: { index: 0, id },
				},
				finishReason: 'tool_calls',
			},
		}
	}
}
