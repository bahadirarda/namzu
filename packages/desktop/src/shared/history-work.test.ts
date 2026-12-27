import { describe, expect, it } from 'vitest'
import { toolTranscriptPresentation } from '../renderer/tool-transcript-presentation.js'
import { transcriptTurns } from '../renderer/transcript-layout.js'
import { turnActivityLabel } from '../renderer/transcript-motion.js'
import {
	type HistoryWorkSnapshot,
	knownActionLabel,
	readStoredUsage,
	restoreHistoryWork,
	seedStoredUsage,
} from './history-work.js'
import { applyEvent, emptyThread, restoreMessages } from './projection.js'
import type { ChatMessage } from './protocol.js'

const messages: ChatMessage[] = [
	{ role: 'user', text: 'Review this.' },
	{ role: 'assistant', text: 'Checking.', phase: 'commentary' },
	{ role: 'user', text: 'Also this.' },
	{ role: 'assistant', text: 'Ready.', phase: 'final_answer' },
	{ role: 'user', text: 'Next request.' },
	{ role: 'assistant', text: 'Failed.' },
]
function snapshot(): HistoryWorkSnapshot {
	return {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 't1', order: 2 },
			{ index: 1, messageId: 'a1', turnId: 't1', order: 3 },
			{ index: 2, messageId: 'steer1', turnId: 't1', order: 6 },
			{ index: 3, messageId: 'a2', turnId: 't1', order: 8 },
			{ index: 4, messageId: 'u2', turnId: 't2', order: 11 },
			{ index: 5, messageId: 'a3', turnId: 't2', order: 13 },
		],
		turns: [
			{
				turnId: 't1',
				userMessageId: 'u1',
				order: 1,
				status: 'completed',
				reason: 'end_turn',
				durationMs: 4321,
			},
			{
				turnId: 't2',
				userMessageId: 'u2',
				order: 10,
				status: 'failed',
				reason: 'SECRET_ERROR',
				durationMs: 500,
			},
		],
		tools: [
			{
				turnId: 't1',
				toolUseId: 'same',
				name: 'write',
				order: 4,
				status: 'completed',
				presentation: { kind: 'diff', path: 'note.txt', before: 'Old', after: 'New' },
			},
			{
				turnId: 't2',
				toolUseId: 'same',
				name: 'bash',
				order: 12,
				status: 'failed',
				presentation: { kind: 'terminal', command: 'false', output: 'Exit 1' },
			},
		],
	}
}

it('restores ordered receipts and actual steering ownership without fabricating host clocks', () => {
	const work = snapshot()
	work.tools.reverse()
	const restored = restoreHistoryWork(emptyThread(), messages, work)
	expect(restored.messages).toEqual(messages)
	expect(restored.timeline).toEqual([
		{ kind: 'message', index: 0, turn: 1 },
		{ kind: 'message', index: 1, turn: 1 },
		{ kind: 'tool', id: '1:same', turn: 1 },
		{ kind: 'message', index: 2, turn: 1 },
		{ kind: 'message', index: 3, turn: 1 },
		{ kind: 'message', index: 4, turn: 2 },
		{ kind: 'tool', id: '2:same', turn: 2 },
		{ kind: 'message', index: 5, turn: 2 },
	])
	expect(restored.turns).toEqual({
		1: { turnId: 't1', recordedDurationMs: 4321, reason: 'end_turn', stopReason: 'end_turn' },
		2: {
			turnId: 't2',
			recordedDurationMs: 500,
			reason: 'error',
			stopReason: 'error',
			error: 'This reply could not finish.',
		},
	})
	expect(restored.tools['1:same']?.view.kind).toBe('diff')
	expect(restored.tools['2:same']?.view.kind).toBe('terminal')
	expect(restored.running).toBe(false)
	expect(restored.permissions).toEqual([])
	expect(restored.retry).toBeUndefined()
	expect(restored.reasoning).toEqual({})
})

it('restores only journal-proven hosted search activity and its recorded boundaries', () => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'provider-hosted-web-search:0:search',
			name: 'Web search',
			order: 4,
			status: 'completed',
			hosted: true,
			startedAt: 1_700_000_000_000,
			endedAt: 1_700_000_002_000,
			presentation: {
				kind: 'generic',
				label: 'Web search: H100 hourly price · 9 sources',
				presentation: 'activity',
			},
		},
	]
	work.turns[0]!.startedAt = 1_700_000_000_000
	work.turns[0]!.endedAt = 1_700_000_005_000
	const restored = restoreHistoryWork(emptyThread(), messages, work)
	const hosted = restored.tools['1:provider-hosted-web-search:0:search']
	expect(hosted?.view).toEqual(work.tools[0]?.presentation)
	expect(hosted?.startedTime).toEqual({ at: 1_700_000_000_000, source: 'journal' })
	expect(hosted?.endedTime).toEqual({ at: 1_700_000_002_000, source: 'journal' })
	expect(restored.turns[1]).toMatchObject({
		startedTime: { at: 1_700_000_000_000, source: 'journal' },
		endedTime: { at: 1_700_000_005_000, source: 'journal' },
	})
	expect(
		toolTranscriptPresentation(restored, '1:provider-hosted-web-search:0:search'),
	).toMatchObject({
		label: 'Searched the web for H100 hourly price',
		state: 'completed',
		detailView: { kind: 'generic', label: 'Web search: H100 hourly price · 9 sources' },
	})
	work.tools[0] = {
		...work.tools[0]!,
		status: 'interrupted',
		presentation: undefined,
		endedAt: undefined,
	}
	const interrupted = restoreHistoryWork(emptyThread(), messages, work)
	expect(
		toolTranscriptPresentation(interrupted, '1:provider-hosted-web-search:0:search'),
	).toMatchObject({ state: 'interrupted', statusLabel: 'Stopped' })
	expect(
		toolTranscriptPresentation(interrupted, '1:provider-hosted-web-search:0:search')?.label,
	).toMatch(/^Searching the web/)
	expect(JSON.stringify(interrupted.tools)).not.toContain('9 sources')
})

it('preserves a live projection and preserves the text-only legacy fallback', () => {
	const thread = {
		...emptyThread(),
		running: true,
		messages: [{ role: 'assistant' as const, text: 'Current' }],
	}
	expect(restoreHistoryWork(thread, messages, snapshot())).toBe(thread)
	expect(restoreHistoryWork(emptyThread(), messages)).toEqual(
		restoreMessages(emptyThread(), messages),
	)
})

it('rejects ambiguous anchors instead of attaching saved work to a different visible message', () => {
	const fallback = restoreMessages(emptyThread(), messages)
	for (const corrupt of [
		(work: HistoryWorkSnapshot) => {
			work.messages[0]!.messageId = 'a1'
		},
		(work: HistoryWorkSnapshot) => {
			work.messages[2]!.order = 1
		},
		(work: HistoryWorkSnapshot) => {
			work.messages[3]!.turnId = 't2'
		},
		(work: HistoryWorkSnapshot) => {
			work.turns[0]!.userMessageId = 'a1'
		},
	]) {
		const work = snapshot()
		corrupt(work)
		expect(restoreHistoryWork(emptyThread(), messages, work)).toEqual(fallback)
	}
})

it('renders missing, interrupted, skipped and cancelled records truthfully without restoring authority', () => {
	const work = snapshot()
	work.partial = true
	work.turns[1]!.status = 'paused'
	work.tools = ['interrupted', 'skipped', 'cancelled'].map((status, index) => ({
		turnId: 't1',
		toolUseId: `tool${index}`,
		name: 'technical_dispatch',
		order: 4 + index,
		status: status as 'interrupted' | 'skipped' | 'cancelled',
		presentation: {
			kind: 'terminal',
			command: 'SHOULD_NOT_CLAIM_EXECUTION',
			output: 'Old success',
		},
	}))
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(thread.partial).toBeUndefined()
	expect(thread.historyWorkPartial).toBe(true)
	expect(thread.turns[2]?.reason).toBe('paused')
	for (const [index, status] of ['interrupted', 'skipped', 'cancelled'].entries()) {
		const view = toolTranscriptPresentation(thread, `1:tool${index}`)
		expect(view?.state).toBe(status)
		expect(view?.label).toBe(
			status === 'skipped' ? 'Skipped technical dispatch' : 'Using technical dispatch',
		)
		expect(view?.statusLabel).toBe(
			status === 'skipped' ? 'Skipped' : status === 'cancelled' ? 'Cancelled' : 'Stopped',
		)
		// A name with no saved view is not expandable; the tooltip says why.
		expect(view?.detailView).toBeUndefined()
		expect(view?.tooltip).toBe('Details were not saved')
	}
	expect(JSON.stringify(thread.tools)).not.toContain('SHOULD_NOT_CLAIM_EXECUTION')
})

it('shows a failed call that never had a label by name, without the unavailable notice', () => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'failed-no-label',
			name: 'message_thread',
			order: 4,
			status: 'failed',
			detailUnavailable: true,
		},
	]
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(thread.historyWorkPartial).toBe(false)
	const view = toolTranscriptPresentation(thread, '1:failed-no-label')
	expect(view?.state).toBe('failed')
	expect(view?.label).toBe('Couldn’t ask a thread')
})

it('copies the closed public view and bounds it without truncating a diff or exposing extension fields', () => {
	const work = snapshot()
	work.tools[0]!.presentation = {
		kind: 'diff',
		before: 'x'.repeat(32768),
		after: 'y',
		privateInput: 'SECRET',
	} as never
	work.tools[1]!.presentation = {
		kind: 'terminal',
		command: 'false',
		output: 'Exit 1',
		privateInput: 'SECRET',
	} as never
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(thread.tools['1:same']?.view).toMatchObject({ kind: 'generic', label: 'Used write' })
	expect(thread.tools['1:same']?.detailUnavailable).toBe(true)
	expect(thread.tools['2:same']?.view).toEqual({
		kind: 'terminal',
		command: 'false',
		output: 'Exit 1',
	})
	expect(JSON.stringify(thread)).not.toContain('SECRET')
})

it('refuses excessive snapshot arrays and ignores malformed tool entries safely', () => {
	const work = snapshot()
	work.tools = Array.from({ length: 101 }, () => work.tools[0]!)
	expect(restoreHistoryWork(emptyThread(), messages, work).tools).toEqual({})
	work.tools = [
		null,
		{ ...snapshot().tools[0], name: 'Bad\nname' },
		{ ...snapshot().tools[0], order: { valueOf: null, toString: null } },
	] as never
	expect(Object.keys(restoreHistoryWork(emptyThread(), messages, work).tools)).toHaveLength(0)
})

it('does not regroup a proved turn across an unanchored visible user message', () => {
	const visible: ChatMessage[] = [
		{ role: 'user', text: 'Prompt A' },
		{ role: 'user', text: 'Legacy prompt' },
		{ role: 'assistant', text: 'Answer A' },
	]
	const work: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u', turnId: 't', order: 2 },
			{ index: 2, messageId: 'a', turnId: 't', order: 4 },
		],
		turns: [{ turnId: 't', userMessageId: 'u', order: 1, status: 'completed' }],
		tools: [{ turnId: 't', toolUseId: 'c', name: 'read', order: 3, status: 'completed' }],
	}
	expect(restoreHistoryWork(emptyThread(), visible, work)).toEqual(
		restoreMessages(emptyThread(), visible),
	)
})

it('uses a neutral receipt when a hidden result has no saved public call caption', () => {
	const work = snapshot()
	work.tools[0]!.presentation = { kind: 'generic', label: '', visibility: 'hidden' }
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(toolTranscriptPresentation(thread, '1:same')).toMatchObject({
		label: 'Saved action',
		state: 'completed',
	})
	expect(thread.tools['1:same']?.view).toEqual(work.tools[0]?.presentation)
	expect(toolTranscriptPresentation(thread, '1:same')?.detailView).toBeUndefined()
})

it('lets a genuine resumed call replace its saved receipt rather than duplicating it', () => {
	const work = snapshot()
	work.turns[1]!.status = 'paused'
	work.tools[1]!.status = 'interrupted'
	let thread = restoreHistoryWork(emptyThread(), messages, work)
	thread = applyEvent(thread, { kind: 'retry', sessionId: 's', turnId: 't2' })
	thread = applyEvent(thread, {
		kind: 'state',
		sessionId: 's',
		running: true,
		queued: [],
	})
	thread = applyEvent(thread, {
		kind: 'update',
		projectId: 'p',
		sessionId: 's',
		update: {
			kind: 'tool_call',
			toolCallId: 'same',
			title: 'bash',
			status: 'pending',
			view: { kind: 'terminal', command: 'actual resumed command', output: '' },
		},
	})
	expect(thread.timeline.filter((entry) => entry.kind === 'tool' && entry.turn === 2)).toHaveLength(
		1,
	)
	expect(toolTranscriptPresentation(thread, '2:same')).toMatchObject({
		state: 'running',
		label: 'Running a command',
		tooltip: 'actual resumed command',
	})
	expect(thread.tools['2:same']?.historicalStatus).toBeUndefined()
})

it('restores a stopped partial reply as the same completed, cancelled message the live view keeps', () => {
	const rows: ChatMessage[] = [
		{ role: 'user', text: 'Write it.', messageId: 'u1' },
		{
			role: 'assistant',
			text: 'Partial words',
			messageId: 'm1',
			phase: 'final_answer',
			time: { at: 5, source: 'journal' },
			stopReason: 'cancelled',
		},
		{ role: 'user', text: 'Again.', messageId: 'u2' },
		{ role: 'assistant', text: 'Done.', messageId: 'a2' },
	]
	const work: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 't1', order: 2 },
			{ index: 2, messageId: 'u2', turnId: 't2', order: 11 },
			{ index: 3, messageId: 'a2', turnId: 't2', order: 13 },
		],
		turns: [
			{ turnId: 't1', userMessageId: 'u1', order: 1, status: 'cancelled', reason: 'cancelled' },
			{ turnId: 't2', userMessageId: 'u2', order: 10, status: 'completed', reason: 'end_turn' },
		],
		tools: [],
	}
	for (const snapshot of [undefined, work]) {
		const thread = restoreHistoryWork(emptyThread(), rows, snapshot)
		expect(thread.messages[1]).toEqual({
			role: 'assistant',
			text: 'Partial words',
			messageId: 'm1',
			phase: 'final_answer',
			time: { at: 5, source: 'journal' },
			status: 'completed',
			stopReason: 'cancelled',
		})
		expect(thread.messages[0]).not.toHaveProperty('stopReason')
		expect(thread.messages[3]).not.toHaveProperty('status')
	}
	const restored = restoreHistoryWork(emptyThread(), rows, work)
	expect(restored.timeline.filter((entry) => entry.kind === 'message').map((e) => e.turn)).toEqual([
		1, 1, 2, 2,
	])
	// A user row can never claim to be a stopped reply.
	expect(
		restoreHistoryWork(emptyThread(), [{ role: 'user', text: 'x', stopReason: 'cancelled' }])
			.messages[0],
	).toEqual({ role: 'user', text: 'x' })
})

it('restores a declined call as the person’s No, with their note, and drops one that claims to have run', () => {
	const view = (note?: string) => ({
		kind: 'generic' as const,
		label: '/repo/src/app.css',
		declined: note ? { note } : {},
		opaqueProviderField: 'PRIVATE_OPAQUE',
	})
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'declined',
			name: 'edit',
			order: 4,
			status: 'failed',
			presentation: view('Keep the old colour.'),
		},
		{
			turnId: 't1',
			toolUseId: 'claimed',
			name: 'edit',
			order: 5,
			status: 'completed',
			presentation: view('I never ran'),
		},
		{
			turnId: 't1',
			toolUseId: 'huge',
			name: 'edit',
			order: 6,
			status: 'failed',
			presentation: view('x'.repeat(8_001)),
		},
	]
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(toolTranscriptPresentation(thread, '1:declined')).toMatchObject({
		state: 'declined',
		label: 'Declined edit to app.css',
		note: 'Keep the old colour.',
	})
	expect(toolTranscriptPresentation(thread, '1:claimed')?.state).not.toBe('declined')
	expect(toolTranscriptPresentation(thread, '1:huge')?.state).not.toBe('declined')
	expect(JSON.stringify(thread.tools)).not.toContain('PRIVATE_OPAQUE')
})

it('names an engine tool without its engine prefix or casing', () => {
	const work = snapshot()
	work.tools[0]!.name = 'claude:TodoWrite'
	work.tools[0]!.presentation = undefined
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	expect(toolTranscriptPresentation(thread, '1:same')?.label).toBe('Updated tasks')
	work.tools[0]!.name = 'server.fetch_page'
	expect(
		toolTranscriptPresentation(restoreHistoryWork(emptyThread(), messages, work), '1:same')?.label,
	).toBe('Used fetch page')
})

it('names the agent and task tools the way the SDK saved-view map does', () => {
	// Mirrors packages/sdk/src/runtime/harness-session/saved-view.test.ts; change both together.
	expect(knownActionLabel('TodoWrite')).toBe('Updated tasks')
	expect(knownActionLabel('update_plan')).toBe('Updated tasks')
	expect(knownActionLabel('engine:spawn_agent')).toBe('Ran agent')
	expect(knownActionLabel('Task')).toBe('Ran agent')
	expect(knownActionLabel('wait_agent')).toBe('Waited for agent')
	expect(knownActionLabel('close_agent')).toBe('Stopped agent')
	expect(knownActionLabel('interruptAgent')).toBe('Stopped agent')
	expect(knownActionLabel('write')).toBeUndefined()
})

it('restores what a call did as fields, drops extra fields, and never keeps a command stream', () => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'run',
			name: 'bash',
			order: 4,
			status: 'failed',
			presentation: { kind: 'terminal', command: 'npm test', output: '' },
			facts: {
				kind: 'command',
				command: 'npm test',
				exitCode: 3,
				stderr: { head: 'secret output', totalLines: 1, totalBytes: 13 },
				extra: 'x',
			},
		} as never,
		{
			turnId: 't2',
			toolUseId: 'bad',
			name: 'read',
			order: 12,
			status: 'completed',
			facts: { kind: 'teleport' },
		} as never,
	]
	const restored = restoreHistoryWork(emptyThread(), messages, work)
	expect(restored.tools['1:run']?.facts).toEqual({
		kind: 'command',
		command: 'npm test',
		exitCode: 3,
	})
	expect(restored.tools['2:bad']?.facts).toBeUndefined()
	expect(toolTranscriptPresentation(restored, '1:run')).toMatchObject({
		label: 'Running a command',
		state: 'failed',
		statusLabel: 'Failed',
	})
})

it('reads a reopened command that Stop ended as stopped, keeping what it was and what it printed', () => {
	const work = snapshot()
	const command = 'npm run deploy -- --target site'
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'stopped',
			name: 'bash',
			order: 4,
			status: 'failed',
			stopped: true,
			presentation: { kind: 'terminal', command, output: 'uploaded 3 of 9' },
			callFacts: { kind: 'command', command, description: 'Deploy the site' },
		},
	]
	const thread = restoreHistoryWork(emptyThread(), messages, work)
	const row = toolTranscriptPresentation(thread, '1:stopped')
	// Not a failure, and never told as done. It is headed as it was live, and opens to what it printed.
	expect(row).toMatchObject({ label: 'Deploy the site', state: 'interrupted' })
	expect(row?.statusLabel).toBe('Stopped')
	expect(row?.detailView).toMatchObject({ kind: 'terminal', output: 'uploaded 3 of 9' })
	// The saved output is what opens: no empty command cell stands in front of it.
	expect(row?.shell).toBeUndefined()
	expect(row?.blockedCommand).toBeUndefined()

	// With nothing printed, the call's description heads the row and the command opens.
	work.tools[0] = {
		...work.tools[0]!,
		presentation: { kind: 'terminal', command, output: '' },
	}
	const silent = toolTranscriptPresentation(
		restoreHistoryWork(emptyThread(), messages, work),
		'1:stopped',
	)
	expect(silent).toMatchObject({ label: 'Deploy the site', state: 'interrupted' })
	expect(silent?.blockedCommand).toBe(command)
})

it.each([
	['write', 'notes/todo.md', 'todo.md'],
	['edit', '/repo/src/app.css', 'app.css'],
	['web_search', 'vite dev server port', 'vite dev server port'],
])('names what a refused %s was about after reopening', (name, label, named) => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'refused',
			name,
			order: 4,
			status: 'failed',
			presentation: { kind: 'generic', label },
			facts: { kind: 'failure', reason: 'blocked', subject: name, refusedBy: 'permissions' },
		},
	]
	const row = toolTranscriptPresentation(
		restoreHistoryWork(emptyThread(), messages, work),
		'1:refused',
	)
	expect(row).toMatchObject({ meta: named, reason: 'Blocked by permissions', state: 'declined' })
})

it.each([
	['grep', 'Search (( in .', 'Error: Invalid regex pattern: Unterminated group.'],
	['skill', 'Read skill review', 'Error: Skill "review" is not available.'],
])('opens a failed %s to what it said after reopening', (name, label, said) => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'failed',
			name,
			order: 4,
			status: 'failed',
			presentation: { kind: 'generic', label },
			failureText: said,
		},
	]
	const row = toolTranscriptPresentation(
		restoreHistoryWork(emptyThread(), messages, work),
		'1:failed',
	)
	expect(row?.state).toBe('failed')
	expect(row?.label).toMatch(/^Couldn’t (search for|use the review skill)/)
	const opens =
		row?.detailView?.kind === 'terminal' ? row.detailView.output : row?.connector?.output
	// A skill's card drops the "Error:" prefix, live and here alike.
	expect(said).toContain(opens)
	expect(opens).toBeTruthy()
})

it.each([
	['grep', 'Search TODO in /etc', 'Declined search for TODO'],
	['glob', 'Find *.pem in /etc', 'Declined listing *.pem'],
	['skill', 'Read skill review', 'Declined the review skill'],
])('keeps a declined %s declined after reopening, with the note', (name, label, said) => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'no',
			name,
			order: 4,
			status: 'failed',
			presentation: { kind: 'generic', label, declined: { note: 'Not that folder.' } },
			// What the model was told about the No, should a host send it.
			failureText: 'Error: Tool "x" was not executed.',
			...(name === 'skill' ? { input: { name: 'review' } } : {}),
		},
	]
	const row = toolTranscriptPresentation(restoreHistoryWork(emptyThread(), messages, work), '1:no')
	expect(row).toMatchObject({ state: 'declined', label: said, note: 'Not that folder.' })
	expect(row?.detailView).toBeUndefined()
	expect(JSON.stringify(row)).not.toContain('not executed')
})

it.each([
	['grep', 'Search TODO in /etc'],
	['glob', 'Find *.pem in /etc'],
])('names what a refused %s was about after reopening', (name, label) => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'refused',
			name,
			order: 4,
			status: 'failed',
			presentation: { kind: 'generic', label },
			facts: { kind: 'failure', reason: 'blocked', subject: name, refusedBy: 'permissions' },
		},
	]
	const row = toolTranscriptPresentation(
		restoreHistoryWork(emptyThread(), messages, work),
		'1:refused',
	)
	expect(row).toMatchObject({ state: 'declined', meta: label, reason: 'Blocked by permissions' })
})

it('names a failed skill load saved before labels were kept, and opens it', () => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'old',
			name: 'skill',
			order: 4,
			status: 'failed',
			detailUnavailable: true,
			failureText: 'Error: Skill "review" is not available.',
			input: { name: 'team__review' },
		},
	]
	const row = toolTranscriptPresentation(restoreHistoryWork(emptyThread(), messages, work), '1:old')
	expect(row).toMatchObject({
		state: 'failed',
		label: 'Couldn’t use the review skill',
		connector: { input: { name: 'team__review' }, output: 'Skill "review" is not available.' },
	})
})

it('opens a reopened skill step to what it was asked, and says nothing about an answer', () => {
	const work = snapshot()
	work.tools = [
		{
			turnId: 't1',
			toolUseId: 'loaded',
			name: 'skill',
			order: 4,
			status: 'completed',
			presentation: { kind: 'generic', label: 'Read skill review' },
			input: { name: 'review', args: 'src/a.ts', cursor: 'opaque' },
		},
	]
	const row = toolTranscriptPresentation(
		restoreHistoryWork(emptyThread(), messages, work),
		'1:loaded',
	)
	expect(row?.connector).toEqual({ input: { name: 'review', args: 'src/a.ts' }, inputOnly: true })
})

describe('the figure read back from the log', () => {
	const stored = { contextTokens: 8_000, contextWindowTokens: 100_000, measuredBy: 'provider' }

	it('fills the ring of a reopened conversation', () => {
		expect(seedStoredUsage(emptyThread(), stored).usage).toEqual({
			contextTokens: 8_000,
			contextWindowTokens: 100_000,
			measuredBy: 'provider',
		})
	})

	it('keeps a count the engine already reported in this run', () => {
		const live = { ...emptyThread(), usage: { contextTokens: 1, contextWindowTokens: 2 } }
		expect(seedStoredUsage(live, stored)).toBe(live)
	})

	it('takes no figure from a bad shape', () => {
		for (const bad of [
			undefined,
			null,
			'x',
			{},
			{ contextTokens: -1, contextWindowTokens: 10 },
			{ contextTokens: 1, contextWindowTokens: 0 },
			{ contextTokens: Number.NaN, contextWindowTokens: 10 },
		])
			expect(seedStoredUsage(emptyThread(), bad).usage).toBeUndefined()
		expect(readStoredUsage({ ...stored, sizeOutOfDate: 'yes' })).not.toHaveProperty('sizeOutOfDate')
		expect(readStoredUsage({ ...stored, sizeOutOfDate: true })).toMatchObject({
			sizeOutOfDate: true,
		})
		expect(readStoredUsage({ ...stored, measuredBy: 'who' })).not.toHaveProperty('measuredBy')
	})
})

it('restores a retried answer as a new turn sharing the original user row', () => {
	const work: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 'failed', order: 2 },
			{ index: 1, messageId: 'a1', turnId: 'retried', order: 5 },
		],
		turns: [
			{ turnId: 'failed', userMessageId: 'u1', order: 1, status: 'failed' },
			{
				turnId: 'retried',
				userMessageId: 'u1',
				order: 4,
				status: 'completed',
				repeated: true,
				reason: 'end_turn',
			},
		],
		tools: [],
	}
	const restored = restoreHistoryWork(
		emptyThread(),
		[
			{ role: 'user', text: 'Retry İstanbul 🐈 東京' },
			{ role: 'assistant', text: 'Finished.' },
		],
		work,
	)
	expect(restored.messages.filter((message) => message.role === 'user')).toHaveLength(1)
	expect(restored.timeline).toEqual([
		{ kind: 'message', index: 0, turn: 1 },
		{ kind: 'message', index: 1, turn: 2 },
	])
	expect(restored.stopReason).toBe('end_turn')
})

describe('a turn the person did not open', () => {
	const rows: ChatMessage[] = [
		{ role: 'user', text: '', hidden: true },
		{ role: 'assistant', text: 'Hello, what shall we do?' },
		{ role: 'user', text: 'Write two threads.' },
		{ role: 'assistant', text: 'Started both.' },
		{ role: 'user', text: '', hidden: true },
		{ role: 'assistant', text: "I'll verify the note.", phase: 'commentary' },
		{ role: 'assistant', text: 'Twelve words.' },
	]
	const work = (): HistoryWorkSnapshot => ({
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'h1', turnId: 't1', order: 2 },
			{ index: 1, messageId: 'a1', turnId: 't1', order: 3 },
			{ index: 2, messageId: 'u2', turnId: 't2', order: 6 },
			{ index: 3, messageId: 'a2', turnId: 't2', order: 7 },
			{ index: 4, messageId: 'h2', turnId: 't3', order: 10 },
			{ index: 5, messageId: 'a3', turnId: 't3', order: 11 },
			{ index: 6, messageId: 'a4', turnId: 't3', order: 15 },
		],
		turns: [
			{ turnId: 't1', userMessageId: 'h1', order: 1, status: 'completed', durationMs: 3000 },
			{ turnId: 't2', userMessageId: 'u2', order: 5, status: 'completed', durationMs: 1000 },
			{ turnId: 't3', userMessageId: 'h2', order: 9, status: 'completed', durationMs: 2000 },
		],
		tools: [{ turnId: 't3', toolUseId: 'c1', name: 'bash', order: 12, status: 'completed' }],
	})

	it('keeps its work and duration but neither shows nor stores the hidden message', () => {
		const restored = restoreHistoryWork(emptyThread(), rows, work())
		expect(restored.messages.map((message) => message.text)).toEqual([
			'Hello, what shall we do?',
			'Write two threads.',
			'Started both.',
			"I'll verify the note.",
			'Twelve words.',
		])
		expect(restored.messages.some((message) => message.hidden)).toBe(false)
		expect(restored.timeline).toEqual([
			{ kind: 'message', index: 0, turn: 1 },
			{ kind: 'message', index: 1, turn: 2 },
			{ kind: 'message', index: 2, turn: 2 },
			{ kind: 'message', index: 3, turn: 3 },
			{ kind: 'tool', id: '3:c1', turn: 3 },
			{ kind: 'message', index: 4, turn: 3 },
		])
		expect(restored.turns[1]).toMatchObject({ recordedDurationMs: 3000, wake: true })
		expect(restored.turns[2]?.wake).toBeUndefined()
		expect(restored.turns[3]).toMatchObject({ recordedDurationMs: 2000, wake: true })
		expect(restored.tools['3:c1']).toBeDefined()
	})

	it('keeps the work line of a turn that began from a hidden row, as it had live', () => {
		const saved = work()
		saved.turns[0] = { ...saved.turns[0]!, durationMs: 7000, reason: 'end_turn', thought: true }
		const restored = restoreHistoryWork(emptyThread(), rows, saved)
		const first = transcriptTurns(restored)[0]
		expect(first?.turn).toBe(1)
		expect(first?.activity).toEqual([{ kind: 'reasoning', id: '1:thought', turn: 1 }])
		expect(turnActivityLabel(restored, 1)).toBe('Worked for 7s')
		// The thought has no text to show: only the line stands for it.
		expect(restored.reasoning['1:thought']?.text).toBe('')
		// A turn that did not think keeps no line, the same as live.
		expect(Object.keys(restored.reasoning)).toEqual(['1:thought'])
	})

	it('shows no hidden message and no work when the snapshot cannot be trusted', () => {
		const broken = work()
		// The turn's first own row is not its starter: the order is ambiguous, so no work is restored.
		broken.messages[0] = { index: 0, messageId: 'h1', turnId: 't9', order: 2 }
		const restored = restoreHistoryWork(emptyThread(), rows, broken)
		expect(restored.messages.some((message) => message.hidden)).toBe(false)
		expect(restored.messages).toHaveLength(5)
		expect(restored.tools).toEqual({})
	})
})
