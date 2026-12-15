import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { startsBeforeReplyEnds } from '../../runtime/query/streaming-starts.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { COMPUTER_TASK_TOOL_NAME, COMPUTER_USE_TOOL_NAME } from '../builtins/computer-use.js'
import { defineTool } from '../defineTool.js'
import { toolShowsImages } from '../tool-images.js'

/**
 * `computer_task` is the conversation's own handle on the screen when the screen steps run on
 * another model, so it is treated like `computer_use` wherever the screen is treated specially.
 */
describe('the tool that hands a screen task over', () => {
	it('is named computer_task, beside computer_use', () => {
		expect(COMPUTER_TASK_TOOL_NAME).toBe('computer_task')
		expect(COMPUTER_USE_TOOL_NAME).toBe('computer_use')
	})

	it('has its result picture kept out of the transcript attachments, as computer_use does', () => {
		expect(toolShowsImages(COMPUTER_USE_TOOL_NAME)).toBe(false)
		expect(toolShowsImages(COMPUTER_TASK_TOOL_NAME)).toBe(false)
		expect(toolShowsImages('read')).toBe(true)
	})

	const asTool = (name: string): ToolDefinition =>
		defineTool({
			name,
			description: 'a tool that reads and may run beside others',
			inputSchema: z.object({}),
			category: 'custom',
			permissions: [],
			readOnly: true,
			destructive: false,
			concurrencySafe: true,
			execute: async () => ({ success: true, output: '' }),
		}) as unknown as ToolDefinition

	it('is never started before the reply that asked for it ends, even if it declares itself safe', () => {
		expect(startsBeforeReplyEnds('peek', asTool('peek'), {}, undefined)).toBe(true)
		expect(
			startsBeforeReplyEnds(
				COMPUTER_TASK_TOOL_NAME,
				asTool(COMPUTER_TASK_TOOL_NAME),
				{},
				undefined,
			),
		).toBe(false)
	})
})
