import { describe, expect, it } from 'vitest'

import { CompactionConfigSchema } from '../../config/runtime.js'
import type { Message } from '../../types/message/index.js'
import { WorkingStateManager } from '../manager.js'
import { renderRestoredContext } from '../restore.js'

const config = CompactionConfigSchema.parse({})

describe('the checklist after a compaction', () => {
	it('goes back as written, with its statuses, in order', () => {
		const manager = new WorkingStateManager(config)
		const text = renderRestoredContext(manager.getState(), {
			checklist: [
				'1. [completed] Read the module',
				'2. [in_progress] Write tests',
				'3. [pending] Run them',
			],
		})
		expect(text).toContain('### Checklist')
		expect(text).toContain(
			'1. [completed] Read the module\n2. [in_progress] Write tests\n3. [pending] Run them',
		)
		expect(text).toContain('todo_write')
	})

	it('adds nothing when there is no checklist', () => {
		const manager = new WorkingStateManager(config)
		expect(renderRestoredContext(manager.getState(), { checklist: [] })).toBeUndefined()
	})
})

describe('a host-triggered pass', () => {
	it('carries the checklist the host hands it, statuses and ids exact', async () => {
		const { compactNow } = await import('../manual.js')
		const { MockLLMProvider } = await import('../../provider/mock.js')
		const { createAssistantMessage, createSystemMessage, createUserMessage } = await import(
			'../../types/message/index.js'
		)
		const messages: Message[] = [createSystemMessage('you are a helper')]
		for (let i = 0; i < 8; i++) {
			messages.push(createUserMessage(`question ${i}`), createAssistantMessage(`answer ${i}`))
		}
		const result = await compactNow({
			messages,
			config: { ...config, keepRecentMessages: 2, llmVerification: false } as never,
			provider: new MockLLMProvider({ turns: [{ text: 'a summary' }] }),
			checklist: ['1. [completed] Read the module', '2. [in_progress] Write tests'],
		})
		expect(String(result?.summary.content)).toContain(
			'1. [completed] Read the module\n2. [in_progress] Write tests',
		)
	})
})
