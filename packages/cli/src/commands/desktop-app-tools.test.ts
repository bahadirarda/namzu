import { ToolManager, toolset } from '@namzu/sdk'
import type {
	HITLDecisionRequest,
	SessionId,
	ToolCallSummary,
	ToolContext,
	ToolDefinition,
	TurnId,
} from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { makeResumeHandler, reviewExemptionFor } from '../tui/agent.js'
import { APP_TOOL_NAMES, buildAppActionTools } from './desktop-app-tools.js'

/**
 * A conversation asking the app to tidy its list. What changes something of the person's is asked
 * about; a title nobody chose and the conversation's own pin are not. The review handler here is
 * the one a turn uses.
 */

const context = {} as ToolContext
const sessionId = '02b19846-c793-4e21-9c6e-21962a7d2de5' as SessionId
const turnId = 'f4e0af37-43f7-48fd-82b0-f1b1c68881d3' as TurnId

const ROWS: Record<string, unknown>[] = [
	{ id: 'mine', title: 'This one', current: true },
	{ id: 'auto', title: 'Fix the login page' },
	{ id: 'chosen', title: 'Release plan', named: true },
]

function app() {
	const asked: Record<string, unknown>[] = []
	const ask = vi.fn(
		async (_session: string, request: Record<string, unknown>): Promise<unknown> => {
			asked.push(request)
			if (request.action === 'list') return { conversations: ROWS }
			if (request.action === 'archive' && request.conversationId === 'self')
				return { deferred: true }
			return {}
		},
	)
	const tools = buildAppActionTools({ sessionId: 'runtime-1', ask })
	const tool = (name: string) => tools.find((item) => item.name === name) as ToolDefinition
	const run = (name: string, input: unknown) => tool(name).execute(input, context)
	const manager = new ToolManager({ toolsets: [toolset('app', tools)], messages: () => [] })
	return { asked, ask, tools, tool, run, manager }
}

async function questionFor(
	mode: 'prompt' | 'accept-edits' | 'plan' | 'strict',
	manager: ToolManager,
	name: string,
	input: unknown,
) {
	const person = vi.fn(async () => ({ kind: 'approve' as const }))
	const handler = makeResumeHandler(
		{ all: false },
		person,
		mode,
		reviewExemptionFor(mode, manager, () => false),
		{},
		undefined,
		undefined,
		{ registry: manager },
	)
	const call: ToolCallSummary = { id: `call_${name}`, name, input, isDestructive: false }
	const request: HITLDecisionRequest = {
		sessionId,
		type: 'tool_review',
		turnId,
		checkpointId: '82267e66-99cd-4ee0-8a15-b8108f6fce73' as never,
		toolCalls: [call],
		perCall: true,
	}
	const decision = await handler(request)
	return { asked: person.mock.calls.length > 0, decision: decision.action }
}

describe('what a change to the conversation list asks first', () => {
	for (const mode of ['prompt', 'accept-edits'] as const) {
		it(`asks, in ${mode}, about everything that is the person's`, async () => {
			const { manager, run } = app()
			const unasked = async (name: string, input: unknown) =>
				!(await questionFor(mode, manager, name, input)).asked

			// Before a listing nothing is known about who titled a conversation.
			expect(await unasked('rename_conversation', { conversation_id: 'auto', title: 'x' })).toBe(
				false,
			)
			await run('list_conversations', {})

			expect(await unasked('list_conversations', {})).toBe(true)
			expect(await unasked('open_beside', { changes: true })).toBe(true)
			expect(await unasked('rename_conversation', { conversation_id: 'auto', title: 'x' })).toBe(
				true,
			)
			expect(await unasked('pin_conversation', { conversation_id: 'self', pinned: true })).toBe(
				true,
			)
			expect(await unasked('pin_conversation', { conversation_id: 'mine', pinned: false })).toBe(
				true,
			)

			expect(await unasked('rename_conversation', { conversation_id: 'chosen', title: 'x' })).toBe(
				false,
			)
			expect(await unasked('pin_conversation', { conversation_id: 'auto', pinned: true })).toBe(
				false,
			)
			expect(await unasked('archive_conversation', { conversation_id: 'auto' })).toBe(false)
			expect(await unasked('archive_conversation', { conversation_id: 'self' })).toBe(false)
			expect(await unasked('unarchive_conversation', { conversation_id: 'auto' })).toBe(false)
		})
	}

	it('asks about renaming one listed as archived, whose titler the app does not say', async () => {
		const { ask, manager, run } = app()
		ask.mockResolvedValueOnce({
			conversations: [...ROWS, { id: 'old', title: 'Tax notes', archived: true }],
		})
		await run('list_conversations', { include_archived: true })
		await run('unarchive_conversation', { conversation_id: 'old' })
		const rename = { conversation_id: 'old', title: 'Notes' }
		expect((await questionFor('prompt', manager, 'rename_conversation', rename)).asked).toBe(true)
	})

	it('refuses every change in plan mode, the unasked ones too, and asks in strict', async () => {
		const { manager, run } = app()
		await run('list_conversations', {})
		for (const [name, input] of [
			['rename_conversation', { conversation_id: 'auto', title: 'x' }],
			['pin_conversation', { conversation_id: 'self', pinned: true }],
		] as const) {
			const planned = await questionFor('plan', manager, name, input)
			expect(planned.decision, name).not.toBe('approve_tools')
			expect((await questionFor('strict', manager, name, input)).decision, name).not.toBe(
				'approve_tools',
			)
		}
	})
})

describe('what the app is asked to do', () => {
	it('offers no way to delete anything', () => {
		const { tools } = app()
		expect(tools.map((item) => item.name)).toEqual([...APP_TOOL_NAMES])
		expect(APP_TOOL_NAMES.some((name) => /delete|remove/.test(name))).toBe(false)
	})

	it('renames with the title it listed, so one changed since is not replaced', async () => {
		const { asked, run } = app()
		await run('list_conversations', { include_archived: true })
		await run('rename_conversation', { conversation_id: 'auto', title: 'Login page' })
		await run('rename_conversation', { conversation_id: 'self', title: 'Tidying' })
		expect(asked).toEqual([
			{ action: 'list', archived: true },
			{ action: 'rename', conversationId: 'auto', title: 'Login page', was: 'Fix the login page' },
			{ action: 'rename', conversationId: 'self', title: 'Tidying', was: 'This one' },
		])
	})

	it('names the conversation on each call a person may be asked about', async () => {
		const { run, tool } = app()
		const label = (name: string, input: unknown) =>
			(tool(name).presentCall?.(input) as { label: string }).label
		expect(label('archive_conversation', { conversation_id: 'auto' })).toBe(
			'Archive a conversation',
		)
		await run('list_conversations', {})
		expect(label('archive_conversation', { conversation_id: 'auto' })).toBe(
			'Archive “Fix the login page”',
		)
		expect(label('archive_conversation', { conversation_id: 'mine' })).toBe(
			'Archive this conversation',
		)
		expect(label('pin_conversation', { conversation_id: 'auto', pinned: false })).toBe(
			'Unpin “Fix the login page”',
		)
	})

	it("fails a call with the app's own words, and says when an archive waits for the reply", async () => {
		const { ask, run } = app()
		expect(await run('archive_conversation', { conversation_id: 'self' })).toMatchObject({
			success: true,
			output: 'This conversation is archived when your reply ends.',
		})
		ask.mockResolvedValueOnce({ error: 'Stop it first.' })
		expect(await run('archive_conversation', { conversation_id: 'auto' })).toMatchObject({
			success: false,
			error: 'Stop it first.',
		})
		ask.mockResolvedValueOnce(undefined)
		expect(await run('unarchive_conversation', { conversation_id: 'auto' })).toMatchObject({
			success: false,
			error: 'The app could not do that.',
		})
	})

	it('opens one thing at a time', async () => {
		const { asked, run } = app()
		for (const input of [{}, { file: 'a.ts', changes: true }, { changes: true, terminal: true }])
			expect(await run('open_beside', input)).toMatchObject({ success: false })
		expect(asked).toEqual([])
		await run('open_beside', { file: 'src/a.ts', line: 12 })
		expect(asked).toEqual([{ action: 'open', file: 'src/a.ts', line: 12 }])
	})
})
