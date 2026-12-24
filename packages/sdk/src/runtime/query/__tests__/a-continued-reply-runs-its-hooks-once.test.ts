import { describe, expect, it } from 'vitest'

import { InMemoryTopicStateStore } from '../../../store/topic/state.js'
import {
	createProjectInstructionMessage,
	createRuntimeContextMessage,
	createUserMessage,
	lastPromptText,
} from '../../../types/message/index.js'
import type { PluginHookEvent, PluginHookResult } from '../../../types/plugin/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { conversation, hooks, limit, said, say, script } from './support/continued.js'

/**
 * The hooks that run once for a message add to what the model is told. A reply
 * that goes on, resumed or cut off and continued, is told the same thing from
 * the log instead of asking them again with a prompt nobody wrote.
 *
 * What a later process needs for that is written beside the turn's prompt: the
 * hooks' text, and the approval policy the host named.
 */

const annotate = (event: PluginHookEvent): PluginHookResult[] =>
	event === 'user_prompt_submit' || event === 'subagent_start'
		? [{ action: 'annotate', text: `added by ${event}` }]
		: []

/** How often `text` occurs in the last request, system prompt included. */
const occurrences = (request: unknown, text: string): number =>
	JSON.stringify(request).split(text).length - 1

describe('a resumed turn', () => {
	it('gives the model what the prompt hook added, without asking it or starting the turn again', async () => {
		const plugin = hooks(annotate)
		const provider = script([limit, limit, say('END')])
		const chat = conversation(provider, { pluginManager: plugin.manager })
		await chat.send('the question')

		await chat.resume()
		const turn = await chat.resume()

		expect(turn.status).toBe('completed')
		expect(plugin.prompts()).toEqual(['the question'])
		expect(plugin.count('turn_start')).toBe(1)
		expect(occurrences(provider.requests.at(-1), 'added by user_prompt_submit')).toBe(1)
	})

	it('submits a message queued while it stood, and keeps what was added before', async () => {
		let submissions = 0
		const plugin = hooks((event) =>
			event === 'user_prompt_submit' ? [{ action: 'annotate', text: `note ${++submissions}` }] : [],
		)
		const queue = new InMemoryTopicStateStore()
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			pluginManager: plugin.manager,
			topicStateStore: queue,
		})
		await chat.send('the question')
		await queue.setQueuedMessages(
			chat.session.topicId,
			chat.session.tenantId,
			[createUserMessage('one more thing')],
			{ revision: 0 },
		)

		await chat.resume()

		expect(plugin.prompts()).toEqual(['the question', 'one more thing'])
		expect(occurrences(provider.requests.at(-1), 'note 1')).toBe(1)
		expect(occurrences(provider.requests.at(-1), 'note 2')).toBe(1)
	})

	it('asks once, with the words it began with, when the log recorded no submission', async () => {
		// As a turn paused by an earlier release reads: no record of either kind.
		const provider = script([limit, limit, say('END')])
		const chat = conversation(provider)
		await chat.send('the old question')
		expect((await chat.records()).map((r) => r.type)).not.toContain('turn_hook_context_recorded')
		const plugin = hooks(annotate)

		await chat.resume({ pluginManager: plugin.manager })
		const turn = await chat.resume({ pluginManager: plugin.manager })

		expect(turn.status).toBe('completed')
		expect(plugin.prompts()).toEqual(['the old question'])
		expect(occurrences(provider.requests.at(-1), 'added by user_prompt_submit')).toBe(1)
		expect(said(provider.requests.at(-1))).toContain('user: the old question')
	})
})

describe('a new turn that only carries the runtime’s reminder', () => {
	it('goes on with what the hooks of a delegated reply added, asking none again', async () => {
		const plugin = hooks(annotate)
		const provider = script([limit, say('END')])
		// Named for both turns: the one that goes on is delegated too.
		const chat = conversation(provider, {
			pluginManager: plugin.manager,
			parentSessionId: '0b0b7a4e-3f0f-4a43-9d0a-4a2b7b9a6c11',
			parentTurnId: generateTurnId(),
		} as object)
		await chat.send('the question')
		const before = plugin.asked.length

		await chat.goOn()

		const after = plugin.asked.slice(before).map((entry) => entry.event)
		expect(after).not.toContain('user_prompt_submit')
		expect(after).not.toContain('subagent_start')
		// It is a new turn, unlike a resume.
		expect(after).toContain('turn_start')
		for (const event of ['subagent_start', 'user_prompt_submit']) {
			expect(plugin.asked.slice(0, before).map((entry) => entry.event)).toContain(event)
			expect(occurrences(provider.requests.at(-1), `added by ${event}`)).toBe(1)
		}
	})

	it('still submits a message queued beside the reminder', async () => {
		const plugin = hooks(annotate)
		const queue = new InMemoryTopicStateStore()
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			pluginManager: plugin.manager,
			topicStateStore: queue,
		})
		await chat.send('the question')
		await queue.setQueuedMessages(
			chat.session.topicId,
			chat.session.tenantId,
			[createUserMessage('one more thing')],
			{ revision: 0 },
		)

		await chat.goOn()

		expect(plugin.prompts()).toEqual(['the question', 'one more thing'])
	})

	it('has no prompt of its own: the last thing asked is still the person’s', () => {
		expect(
			lastPromptText([
				createUserMessage('what I asked'),
				createProjectInstructionMessage('POLICY', ['AGENTS.md']),
				createRuntimeContextMessage('Go on.', 'reminder'),
			]),
		).toBe('what I asked')
	})
})

describe('what a turn writes for the next process', () => {
	/** Refuses the first `failures` appends of `record`. */
	function failing(record: string, failures: number) {
		const plugin = hooks(annotate)
		const provider = script([limit, say('END')])
		const chat = conversation(provider, { pluginManager: plugin.manager })
		const append = chat.log.append.bind(chat.log)
		let left = failures
		chat.log.append = async (lease, draft) => {
			if (draft.type === record && left-- > 0) throw new Error('the disk refused')
			return append(lease, draft)
		}
		return { chat, plugin, provider }
	}

	it('names the approval policy after the prompt, retried once, and again for a resume', async () => {
		const { chat } = failing('turn_approval_policy_recorded', 1)
		await chat.send('go', { approvalPolicyName: 'strict' })

		await chat.resume({ approvalPolicyName: 'classify' })

		const written = await chat.records()
		const policies = written.flatMap((record) =>
			record.type === 'turn_approval_policy_recorded' ? [record.name] : [],
		)
		expect(policies).toEqual(['strict', 'classify'])
		const prompt = written.findIndex((r) => r.type === 'message' && r.role === 'user')
		expect(written.findIndex((r) => r.type === 'turn_approval_policy_recorded')).toBeGreaterThan(
			prompt,
		)
	})

	it.each(['turn_approval_policy_recorded', 'turn_hook_context_recorded'])(
		'fails a turn that cannot write %s twice, its prompt kept, before anything could pause it',
		async (record) => {
			const { chat, plugin, provider } = failing(record, 2)

			const outcome = await chat.send('go', { approvalPolicyName: 'strict' }).then(
				(turn) => turn.status,
				() => 'failed',
			)

			expect(outcome).toBe('failed')
			expect(provider.requests).toHaveLength(0)
			expect(plugin.count('user_prompt_submit')).toBe(1)
			const written = await chat.records()
			expect(written.some((r) => r.type === 'message' && r.role === 'user')).toBe(true)
			expect(written.map((r) => r.type)).not.toContain('turn_paused')
		},
	)
})
