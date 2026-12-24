import { describe, expect, it } from 'vitest'

import { readFoldedHistory } from '../../../manager/session/turn-recorder.js'
import { InMemoryTopicStateStore, type TopicStateStore } from '../../../store/topic/state.js'
import type { InputGuardrail } from '../../../types/guardrail/index.js'
import type { TenantId, TopicId } from '../../../types/ids/index.js'
import {
	type Message,
	createProjectInstructionMessage,
	createUserMessage,
} from '../../../types/message/index.js'
import { StaleTopicStateError } from '../../../types/topic/state.js'
import { findPendingCheckpoint } from '../checkpoint.js'
import {
	type Extra,
	call,
	conversation,
	hooks,
	limit,
	said,
	say,
	script,
} from './support/continued.js'

/**
 * A resume has no new message of its own, but things arrive with it: the
 * messages left in the topic's queue, and project instructions that changed
 * while the reply stood.
 */

/** Project instructions a test can rewrite, or make unreadable. */
function instructions() {
	const state = { policy: 'POLICY A', unreadable: false, onFail: async () => {} }
	const context: Extra['projectInstructionContext'] = {
		prepareInitialSnapshot: async () => {
			if (state.unreadable) {
				await state.onFail()
				throw new Error('the instructions cannot be read')
			}
			return createProjectInstructionMessage(state.policy, ['AGENTS.md'])
		},
		observeToolResult: () => undefined,
	}
	return { state, context }
}

/** The person walks away from the first approval question. */
const asking: Extra = {
	resumeHandler: async (request) =>
		request.type === 'tool_review'
			? { action: 'pause', reason: 'ask me later' }
			: { action: 'continue' },
}

const approve: Extra = { pendingDecision: { action: 'approve_tools' } }

type Scope = { readonly topicId: TopicId; readonly tenantId: TenantId }

function queue() {
	const store = new InMemoryTopicStateStore()
	return {
		store,
		async add(scope: Scope, ...messages: Message[]) {
			const state = await store.getState(scope.topicId, scope.tenantId)
			await store.setQueuedMessages(
				scope.topicId,
				scope.tenantId,
				[...(state?.queuedMessages ?? []), ...messages],
				{ revision: state?.revision ?? 0 },
			)
		},
		async left(scope: Scope) {
			const state = await store.getState(scope.topicId, scope.tenantId)
			return (state?.queuedMessages ?? []).map((message) => message.content)
		},
	}
}

/** A queued message naming a stored picture. */
const withPicture = (text: string, ref: string): Message => ({
	...createUserMessage(text),
	attachments: [{ type: 'stored', ref, kind: 'image', mediaType: 'image/png' }],
})

describe('the project’s instructions on a resume', () => {
	it('are sent again only when they changed', async () => {
		const project = instructions()
		const provider = script([limit, limit, say('END')])
		const chat = conversation(provider, { projectInstructionContext: project.context })
		await chat.send('go')
		const count = (policy: string) =>
			said(provider.requests.at(-1)).filter((line) => line.includes(policy)).length

		await chat.resume()
		expect(count('POLICY A')).toBe(1)
		project.state.policy = 'POLICY B'
		await chat.resume()

		expect(count('POLICY A')).toBe(1)
		expect(count('POLICY B')).toBe(1)
	})
})

describe('a message queued while a call waits for approval', () => {
	it('reaches the model after the result, and the log still holds the call', async () => {
		const provider = script([call, say('END')])
		const later = queue()
		const chat = conversation(provider, {
			...asking,
			topicStateStore: later.store,
			// Written on the resume, while the parked call is still to be put back.
			approvalPolicyName: 'prompt',
		})
		await chat.send('go')
		await later.add(chat.session, createUserMessage('and this'))

		const turn = await chat.resume(approve)

		expect(turn.stopReason).toBe('end_turn')
		expect(chat.touched).toHaveLength(1)
		expect(said(provider.requests.at(-1))).toEqual([
			'user: go',
			'assistant: ',
			'tool: touched',
			'user: and this',
		])
		const kept = (await readFoldedHistory(chat.log)).map((entry) => entry.message)
		const asked = kept.findIndex((m) => m.role === 'assistant' && m.toolCalls?.length)
		const answered = kept.findIndex((m) => m.role === 'tool')
		expect(asked).toBeGreaterThanOrEqual(0)
		expect(answered).toBeGreaterThan(asked)
		expect(await later.left(chat.session)).toEqual([])
	})

	it('is shown to input guardrails, with changed instructions, before the call runs; a refusal ends the wait', async () => {
		const seen: string[] = []
		const refuseB: InputGuardrail = ({ messages }) => {
			const text = said(messages).join('\n')
			seen.push(text)
			return text.includes('POLICY B') ? { action: 'block', reason: 'B' } : { action: 'pass' }
		}
		const project = instructions()
		const later = queue()
		const provider = script([call, say('END')])
		const chat = conversation(provider, {
			...asking,
			projectInstructionContext: project.context,
			topicStateStore: later.store,
			inputGuardrails: [refuseB],
		})
		await chat.send('go')
		expect(await findPendingCheckpoint(chat.log)).not.toBeNull()
		project.state.policy = 'POLICY B'
		await later.add(chat.session, createUserMessage('and this'))

		const turn = await chat.resume(approve)

		expect(turn.stopReason).toBe('input_guardrail')
		expect(seen.at(-1)).toContain('POLICY B')
		expect(seen.at(-1)).toContain('and this')
		expect(chat.touched).toEqual([])
		expect(provider.requests).toHaveLength(1)
		expect(await findPendingCheckpoint(chat.log)).toBeNull()
		const kept = (await readFoldedHistory(chat.log)).map((entry) => String(entry.message.content))
		expect(kept).toContain('and this')
	})
})

describe('a resume that cannot start', () => {
	it('leaves queued messages queued, in order, when the instructions cannot be read', async () => {
		const project = instructions()
		const later = queue()
		const plugin = hooks()
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			projectInstructionContext: project.context,
			topicStateStore: later.store,
			pluginManager: plugin.manager,
		})
		await chat.send('go')
		await later.add(chat.session, createUserMessage('first'))
		project.state.unreadable = true
		// Written by somebody else while the resume is failing.
		project.state.onFail = () => later.add(chat.session, createUserMessage('second'))

		await expect(chat.resume()).rejects.toThrow('the instructions cannot be read')

		expect(await later.left(chat.session)).toEqual(['first', 'second'])
		expect(plugin.prompts()).toEqual(['go'])
		expect(provider.requests).toHaveLength(1)
	})

	it('keeps a message whose attachment store is away, and sends the picture next time', async () => {
		let away = true
		const later = queue()
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			topicStateStore: later.store,
			attachmentStore: {
				put: async () => 'unused',
				get: async () => {
					if (away) throw new Error('the store is away')
					return { data: 'aGVsbG8=', mediaType: 'image/png' }
				},
			},
		})
		await chat.send('go')
		await later.add(chat.session, withPicture('see this', 'att_1'))

		await expect(chat.resume()).rejects.toThrow('the store is away')
		expect(await later.left(chat.session)).toEqual(['see this'])
		away = false
		await chat.resume()

		expect(JSON.stringify(provider.requests.at(-1))).toContain('aGVsbG8=')
		expect(await later.left(chat.session)).toEqual([])
	})

	it('drops a message whose stored attachment is gone, so it stops one turn only', async () => {
		const later = queue()
		const provider = script([say('END')])
		const chat = conversation(provider, {
			topicStateStore: later.store,
			attachmentStore: { put: async () => 'unused', get: async () => undefined },
		})
		await later.add(chat.session, withPicture('lost picture', 'att_gone'))
		await later.add(chat.session, createUserMessage('plain words'))

		await expect(chat.send('one')).rejects.toThrow()
		expect(await later.left(chat.session)).toEqual(['plain words'])
		const turn = await chat.send('two')

		expect(turn.status).toBe('completed')
		const sent = said(provider.requests.at(-1))
		expect(sent).toContain('user: plain words')
		expect(sent).toContain('user: two')
		expect(sent.join('\n')).not.toContain('lost picture')
	})

	it.each([
		['a write that lost a race is made again', 'stale', ['mine', 'theirs']],
		['a write that may have landed is not', 'unknown', ['mine']],
	])('%s', async (_name, failure, expected) => {
		const project = instructions()
		project.state.unreadable = true
		const later = queue()
		let failed = false
		const store: TopicStateStore = {
			getState: (topic, tenant) => later.store.getState(topic, tenant),
			setPermissionMode: (topic, tenant, mode, options) =>
				later.store.setPermissionMode(topic, tenant, mode, options),
			setQueuedMessages: async (topic, tenant, messages, options) => {
				// The first write of anything is the one that puts the messages back.
				if (messages.length === 0 || failed) {
					return later.store.setQueuedMessages(topic, tenant, messages, options)
				}
				failed = true
				if (failure === 'stale') {
					await later.add(chat.session, createUserMessage('theirs'))
					throw new StaleTopicStateError({
						topicId: topic,
						expectedRevision: options.revision,
						actualRevision: options.revision + 1,
					})
				}
				await later.store.setQueuedMessages(topic, tenant, messages, options)
				throw new Error('the acknowledgement was lost')
			},
		}
		const chat = conversation(script([]), {
			projectInstructionContext: project.context,
			topicStateStore: store,
		})
		await later.add(chat.session, createUserMessage('mine'))

		await expect(chat.send('go')).rejects.toThrow('the instructions cannot be read')

		expect(await later.left(chat.session)).toEqual(expected)
	})
})
