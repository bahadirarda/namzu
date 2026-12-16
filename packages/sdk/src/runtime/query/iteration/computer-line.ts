import type { ChatCompletionParams, StreamChunk } from '../../../types/provider/index.js'
import { generateToolCallId } from '../../../utils/id.js'
import { parseComputerCommand } from './computer-command.js'

export interface ComputerTail {
	readonly sourceFrame: string
	readonly frame: string
	readonly part: string
	readonly callId: string
	readonly buffered?: StreamChunk
}

/** A newline commits a single reviewed action. Only an explicit "more"
 * from a measured editor sequence can keep this same text item open. */
export function computerLineReader(
	params: ChatCompletionParams,
	prefix?: string,
	resume?: ComputerTail,
) {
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
	let part: string | undefined = resume?.part
	let passed = false
	return (
		chunk: StreamChunk,
	): 'wait' | 'invalid' | { chunk: StreamChunk; committedChars?: number; more?: ComputerTail } => {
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
		const line = content.slice(marker.length, end).replace(/\r$/u, '')
		const more = line.startsWith('more ')
		const action = parseComputerCommand(more ? line.slice(5) : line)
		if (!action) return 'invalid'
		const sourceFrame = 'screenshot_id' in action ? action.screenshot_id : undefined
		// A click or focus can change the recipient of text. Always return to the
		// model after either. Only navigation/deletion may precede another edit.
		if (more || resume) {
			if (
				!sourceFrame ||
				(resume && sourceFrame !== resume.sourceFrame) ||
				!(
					action.type === 'key' ||
					action.type === 'batch' ||
					(!more && action.type === 'type_text')
				)
			)
				return 'invalid'
		}
		const id = generateToolCallId()
		const rest = content.slice(end + 1)
		if (more && (rest.length > 8192 || (chunk.finishReason && !rest.includes('\n'))))
			return 'invalid'
		const next =
			more && sourceFrame
				? {
						sourceFrame,
						frame: resume?.frame ?? sourceFrame,
						part: identity,
						callId: id,
						...(rest
							? {
									buffered: {
										id: chunk.id,
										delta: { textPart: delta.textPart, content: rest },
										finishReason: chunk.finishReason,
									},
								}
							: {}),
					}
				: undefined
		return {
			committedChars: more ? end + 1 : content.length,
			...(next ? { more: next } : {}),
			chunk: {
				id: chunk.id,
				delta: {
					toolCalls: [
						{
							index: 0,
							id,
							type: 'function',
							function: {
								name: 'computer_use',
								arguments: JSON.stringify(
									resume ? { ...action, screenshot_id: resume.frame } : action,
								),
							},
						},
					],
					toolCallEnd: { index: 0, id },
				},
				finishReason: 'tool_calls',
			},
		}
	}
}
