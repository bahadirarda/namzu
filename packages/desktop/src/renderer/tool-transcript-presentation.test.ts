import type { ToolCallView } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { actionRunLabel, runActionOf } from './transcript-layout.js'

function start(view: ToolCallView, title = 'custom_tool'): ThreadState {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'session',
		prompt: 'Do the work',
	})
	thread = applyEvent(thread, { kind: 'state', sessionId: 'session', running: true, queued: [] })
	return result(thread, view, 'pending', title)
}
function result(
	thread: ThreadState,
	view: ToolCallView,
	status: 'pending' | 'completed' | 'failed',
	title = 'custom_tool',
): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 'session',
		projectId: 'project',
		update: { kind: 'tool_call', toolCallId: 'call', title, status, view },
	})
}
const key = '1:call'

it('keeps a proved skipped historical action distinct from successful execution', () => {
	const thread = result(
		start({ kind: 'generic', label: 'Saved action' }),
		{
			kind: 'generic',
			label: 'Skipped action\nDetails were not recorded.',
		},
		'completed',
	)
	thread.running = false
	thread.tools[key] = { ...thread.tools[key]!, historicalStatus: 'skipped' }
	expect(toolTranscriptPresentation(thread, key)).toMatchObject({
		state: 'skipped',
		statusLabel: 'Skipped',
	})
})

it('does not admit a historical display marker from a live ACP action update', () => {
	for (const status of ['pending', 'failed'] as const) {
		const thread = applyEvent(start({ kind: 'generic', label: 'Read the guide' }), {
			kind: 'update',
			sessionId: 'session',
			projectId: 'project',
			update: {
				kind: 'tool_call',
				toolCallId: 'call',
				title: 'Read the guide',
				status,
				view: { kind: 'generic', label: 'Read the guide' },
				historicalStatus: 'skipped',
			} as never,
		})
		expect(thread.tools[key]?.historicalStatus).toBeUndefined()
		expect(toolTranscriptPresentation(thread, key)?.state).toBe(
			status === 'pending' ? 'running' : 'failed',
		)
	}
})

describe('authored tool content', () => {
	it('names an actual conversation lookup without pretending its query was a web search', () => {
		const pending = start(
			{ kind: 'generic', label: 'web_search', presentation: 'activity' },
			'search_conversation',
		)
		const completed = result(
			pending,
			{ kind: 'terminal', output: 'Matching prior messages' },
			'completed',
			'search_conversation',
		)
		expect(toolTranscriptPresentation(completed, key)).toMatchObject({
			label: 'Checked earlier messages',
			state: 'completed',
			quietCompleted: true,
			callDetail: { kind: 'generic', label: 'web_search' },
			detailView: { kind: 'terminal', output: 'Matching prior messages' },
		})
		expect(toolTranscriptPresentation(pending, key)?.label).toBe('Checking earlier messages')
		expect(
			toolTranscriptPresentation(
				result(pending, { kind: 'terminal', output: '' }, 'failed', 'search_conversation'),
				key,
			),
		).toMatchObject({ label: 'Checking earlier messages', state: 'failed', statusLabel: 'Failed' })
		const actualOtherTool = result(
			start({ kind: 'generic', label: 'web_search' }, 'other_tool'),
			{ kind: 'generic', label: 'web_search' },
			'completed',
			'other_tool',
		)
		expect(toolTranscriptPresentation(actualOtherTool, key)?.label).toBe('web_search')
	})

	it('keeps provider-hosted search state separate from local earlier-message checks', () => {
		const thread = result(
			start({ kind: 'generic', label: '' }, 'Web search'),
			{ kind: 'generic', label: 'Web search: H100 price · 10 sources' },
			'completed',
			'Web search',
		)
		thread.tools[key] = {
			...thread.tools[key]!,
			toolCallId: 'provider-hosted-web-search:2:actual-provider-id',
		}
		expect(toolTranscriptPresentation(thread, key)).toMatchObject({
			label: 'Searched the web for H100 price',
			state: 'completed',
			quietCompleted: true,
			detailView: { kind: 'generic', label: 'Web search: H100 price · 10 sources' },
		})
	})

	it('preserves a task action caption when success adds no receipt, without deleting the tool or mutating state', () => {
		const thread = result(
			start({ kind: 'generic', label: 'Add task · Verify output', presentation: 'activity' }),
			{ kind: 'generic', label: '', visibility: 'hidden' },
			'completed',
		)
		const before = structuredClone(thread)
		expect(toolTranscriptPresentation(thread, key)).toEqual({
			label: 'Add task · Verify output',
			kind: 'other',
			state: 'completed',
			statusLabel: 'Completed',
		})
		expect(thread).toEqual(before)
		expect(thread.tools[key]?.view).toEqual({ kind: 'generic', label: '', visibility: 'hidden' })
	})

	it('renders a single authored line once but keeps different or multiline result evidence inspectable', () => {
		const call = start({
			kind: 'generic',
			label: 'Read the project guide',
			presentation: 'activity',
		})
		expect(toolTranscriptPresentation(call, key)?.detailView).toBeUndefined()
		const different: ToolCallView = { kind: 'generic', label: 'The guide is unavailable' }
		const failed = result(call, different, 'failed')
		expect(toolTranscriptPresentation(failed, key)).toMatchObject({
			label: 'Read the project guide',
			state: 'failed',
			detailView: different,
		})
		const multiline: ToolCallView = {
			kind: 'generic',
			label: 'Read the project guide\nImportant detail',
		}
		expect(toolTranscriptPresentation(result(call, multiline, 'completed'), key)?.detailView).toBe(
			multiline,
		)
	})

	it('shows an explicit user cancellation neutrally and retains its explanation', () => {
		const view: ToolCallView = {
			kind: 'generic',
			label: 'Cancelled — nothing was saved',
			outcome: 'cancelled',
		}
		const cancelled = result(start({ kind: 'generic', label: 'Propose a skill' }), view, 'failed')
		expect(toolTranscriptPresentation(cancelled, key)).toEqual({
			label: 'Propose a skill',
			kind: 'other',
			state: 'cancelled',
			statusLabel: 'Cancelled',
			detailView: view,
		})
		expect(cancelled.tools[key]?.status).toBe('failed')
	})

	it('never uses the hidden-success hint to discard failed result text', () => {
		const view: ToolCallView = {
			kind: 'generic',
			label: 'Nothing could be saved',
			visibility: 'hidden',
		}
		const thread = result(start({ kind: 'generic', label: 'Save the note' }), view, 'failed')
		expect(toolTranscriptPresentation(thread, key)?.detailView).toBe(view)
	})

	it('keeps completion-only legacy rows readable and unknown tools independent of name matching', () => {
		const thread = result(
			emptyThread(),
			{ kind: 'generic', label: '', visibility: 'hidden' },
			'completed',
			'plugin operation',
		)
		expect(toolTranscriptPresentation(thread, '0:call')).toEqual({
			label: 'plugin operation',
			kind: 'other',
			state: 'completed',
			statusLabel: 'Completed',
		})
		expect(toolTranscriptPresentation(thread, 'missing')).toBeUndefined()
	})

	it('ignores whitespace-only captions and commands without changing substantive authored evidence', () => {
		const hidden = result(
			emptyThread(),
			{ kind: 'generic', label: '', visibility: 'hidden' },
			'completed',
			' \n ',
		)
		expect(toolTranscriptPresentation(hidden, '0:call')?.label).toBe('Tool action')
		const diff: ToolCallView = {
			kind: 'diff',
			label: '  \n ',
			path: 'note.txt',
			before: 'Original bytes',
			after: 'Actual changed bytes',
		}
		expect(
			toolTranscriptPresentation(result(emptyThread(), diff, 'completed'), '0:call'),
		).toMatchObject({
			label: 'Edited note.txt',
			kind: 'edit',
			file: { name: 'note.txt', path: 'note.txt' },
		})
		// The Before/After block is not drawn in the transcript; the Changes panel shows it.
		expect(
			toolTranscriptPresentation(result(emptyThread(), diff, 'completed'), '0:call')?.detailView,
		).toBeUndefined()
		const unnamed = { ...diff, path: undefined, label: '  Change the summary  ' }
		expect(
			toolTranscriptPresentation(result(emptyThread(), unnamed, 'completed'), '0:call')?.label,
		).toBe(unnamed.label)
		const read = start({
			kind: 'generic',
			label: 'Read the project guide',
			presentation: 'activity',
		})
		const output: ToolCallView = { kind: 'terminal', command: ' \n ', output: 'Actual guide text' }
		expect(toolTranscriptPresentation(result(read, output, 'completed'), key)).toMatchObject({
			label: 'Read the project guide',
			detailView: output,
		})
	})
})

describe('actual tool lifecycle', () => {
	it('calls only the exact active pending action waiting, not sibling actions or a settled/historical call', () => {
		let thread = start({ kind: 'terminal', command: 'pwd', output: '' })
		thread = applyEvent(thread, {
			kind: 'permission',
			request: {
				id: 'approval',
				sessionId: 'session',
				projectId: 'project',
				calls: [{ id: 'other-call', name: 'exec', input: {}, isDestructive: false }],
			},
		})
		expect(toolTranscriptPresentation(thread, key)?.state).toBe('running')
		thread = applyEvent(thread, {
			kind: 'permission',
			request: {
				id: 'matching',
				sessionId: 'session',
				projectId: 'project',
				calls: [{ id: 'call', name: 'exec', input: {}, isDestructive: false }],
			},
		})
		expect(toolTranscriptPresentation(thread, key)).toMatchObject({
			label: 'Waiting to run pwd',
			tooltip: 'pwd',
			state: 'waiting',
			statusLabel: 'Waiting',
		})
		expect(
			toolTranscriptPresentation(
				result(thread, { kind: 'terminal', command: 'pwd', output: 'workspace' }, 'completed'),
				key,
			)?.state,
		).toBe('completed')
		thread = applyEvent(thread, { kind: 'state', sessionId: 'session', running: false, queued: [] })
		expect(toolTranscriptPresentation(thread, key)?.state).toBe('interrupted')
		thread = applyEvent(thread, { kind: 'prompt', sessionId: 'session', prompt: 'Next' })
		thread = applyEvent(thread, { kind: 'state', sessionId: 'session', running: true, queued: [] })
		expect(toolTranscriptPresentation(thread, key)?.state).toBe('interrupted')
	})

	it('opens nothing for a failed command whose output was not kept', () => {
		const terminal = start({ kind: 'terminal', command: 'false', output: '' })
		const failed = result(terminal, { kind: 'terminal', command: 'false', output: '' }, 'failed')
		expect(toolTranscriptPresentation(failed, key)?.detailView).toBeUndefined()
	})

	it('heads a command that starts by moving into a folder with what it runs, the folder beside it', () => {
		const typed = 'cd packages/b && npm test 2>&1 | tail -40'
		const running = start({ kind: 'terminal', command: typed, output: '' })
		const row = toolTranscriptPresentation(running, key)
		expect(row?.label).toBe('Running a command')
		expect(row?.meta).toBe('npm test 2>&1 | tail -40 · in packages/b')
		// The whole line stays where a person inspects it.
		expect(row?.tooltip).toBe(typed)
		const failed = result(running, { kind: 'terminal', command: typed, output: 'x' }, 'failed')
		expect(toolTranscriptPresentation(failed, key)).toMatchObject({
			label: 'Running a command',
			state: 'failed',
			statusLabel: 'Failed',
		})
		expect(toolTranscriptPresentation(failed, key)?.meta).toBe(
			'npm test 2>&1 | tail -40 · in packages/b',
		)
	})

	it('leaves a line alone when the move is not at its start or has nothing after it', () => {
		for (const command of ['cd packages/b', 'cd -', 'echo hi && cd a && ls']) {
			const row = toolTranscriptPresentation(start({ kind: 'terminal', command, output: '' }), key)
			expect(row?.label, command).toBe('Running a command')
			expect(row?.meta, command).toBe(command)
		}
	})

	it('labels failed commands truthfully but does not call a plain result a command execution', () => {
		const terminal = start({ kind: 'terminal', command: 'pwd', output: '' })
		expect(toolTranscriptPresentation(terminal, key)?.label).toBe('Running a command')
		expect(
			toolTranscriptPresentation(
				result(terminal, { kind: 'terminal', command: 'pwd', output: 'Actual failure' }, 'failed'),
				key,
			),
		).toMatchObject({ label: 'Running a command', state: 'failed', statusLabel: 'Failed' })
		expect(
			toolTranscriptPresentation(
				result(terminal, { kind: 'terminal', output: 'workspace' }, 'completed'),
				key,
			)?.label,
		).toBe('Ran a command')
		const read = start({
			kind: 'generic',
			label: 'Read the project guide',
			presentation: 'activity',
		})
		const output: ToolCallView = { kind: 'terminal', output: 'Actual guide text' }
		expect(toolTranscriptPresentation(result(read, output, 'completed'), key)).toMatchObject({
			label: 'Read the project guide',
			detailView: output,
		})
	})

	it('does not turn a pending generic view into a completed cancellation', () => {
		const thread = start({ kind: 'generic', label: 'Prepare the proposal', outcome: 'cancelled' })
		expect(toolTranscriptPresentation(thread, key)?.state).toBe('running')
	})
})

describe('a call the person declined', () => {
	const declined = (title: string, label: string, note?: string) =>
		result(
			start({ kind: 'diff', path: '/repo/src/app.css', before: 'a', after: 'b' }, title),
			{ kind: 'generic', label, declined: note ? { note } : {} },
			'failed',
			title,
		)

	it('reads "Declined edit to app.css" in a state of its own, not as a failure', () => {
		const row = toolTranscriptPresentation(
			declined('edit', '/repo/src/app.css', 'Keep the old colour.'),
			key,
		)
		expect(row).toMatchObject({
			label: 'Declined edit to app.css',
			lead: 'Declined edit to',
			kind: 'edit',
			state: 'declined',
			statusLabel: 'Declined',
			file: { name: 'app.css', path: '/repo/src/app.css' },
		})
	})

	it('carries what the person said as a note, and has none without one', () => {
		const withNote = toolTranscriptPresentation(
			declined('edit', '/repo/src/app.css', 'Keep the old colour.'),
			key,
		)
		expect(withNote?.note).toBe('Keep the old colour.')
		expect(withNote?.detailView).toBeUndefined()
		const bare = toolTranscriptPresentation(declined('edit', '/repo/src/app.css'), key)
		expect(bare?.note).toBeUndefined()
	})

	it('names a declined command and a declined write', () => {
		expect(
			toolTranscriptPresentation(declined('bash', 'rm -rf build\nsecond line'), key),
		).toMatchObject({
			label: 'Declined command',
			kind: 'command',
			tooltip: 'rm -rf build',
			state: 'declined',
		})
		expect(toolTranscriptPresentation(declined('powershell', 'Get-Date'), key)).toMatchObject({
			label: 'Declined command',
			kind: 'command',
			state: 'declined',
		})
		expect(toolTranscriptPresentation(declined('write', 'notes/todo.md'), key)).toMatchObject({
			label: 'Declined write to todo.md',
		})
		expect(toolTranscriptPresentation(declined('fetch_page', 'https://x.test'), key)).toMatchObject(
			{
				label: 'Declined that action',
				state: 'declined',
			},
		)
	})

	it('leaves a refusal that carries no declined field as a failure', () => {
		const refused = result(
			start({ kind: 'generic', label: 'Edit app.css' }, 'edit'),
			{ kind: 'generic', label: 'Error: Tool "edit" was not executed. Strict mode.' },
			'failed',
			'edit',
		)
		expect(toolTranscriptPresentation(refused, key)?.state).toBe('failed')
	})
})

it('does not open a finished command that printed nothing', () => {
	const thread = result(
		start({ kind: 'generic', label: 'ls' }, 'bash'),
		{ kind: 'terminal', command: 'ls', output: '' },
		'completed',
		'bash',
	)
	expect(toolTranscriptPresentation(thread, key)?.detailView).toBeUndefined()
	expect(toolTranscriptPresentation(thread, key)?.tooltip).toBe('ls')
})

describe('a skill row', () => {
	const call = (status: 'pending' | 'completed' | 'failed', label = 'Read skill document') => {
		let thread = start({ kind: 'generic', label, presentation: 'activity' }, 'skill')
		if (status !== 'pending')
			thread = result(
				thread,
				{ kind: 'generic', label: 'read', visibility: 'hidden' },
				status,
				'skill',
			)
		return thread
	}
	it('says which skill was used, in plain words, and opens to nothing', () => {
		expect(toolTranscriptPresentation(call('pending'), key)).toMatchObject({
			label: 'Using the document skill',
			kind: 'skill',
			skill: 'document',
		})
		const done = toolTranscriptPresentation(call('completed'), key)
		expect(done).toMatchObject({ label: 'Used the document skill', state: 'completed' })
		expect(done?.detailView).toBeUndefined()
		expect(toolTranscriptPresentation(call('failed'), key)?.label).toBe(
			'Couldn’t use the document skill',
		)
	})
	it('names a plugin skill by the part a person knows, and a continued read the same way', () => {
		expect(
			toolTranscriptPresentation(call('completed', 'Read skill kit__document (continued)'), key)
				?.skill,
		).toBe('document')
	})
	it('leaves the call that lists skills as an ordinary row', () => {
		expect(toolTranscriptPresentation(call('pending', 'List skills'), key)?.kind).toBe('other')
	})
})

describe('a question the agent put to the person', () => {
	const call = (status: 'pending' | 'completed' | 'failed') => {
		let thread = start(
			{ kind: 'generic', label: '{"questions":[{"question":"Who?"}]}' },
			'ask_user_question',
		)
		if (status !== 'pending')
			thread = result(
				thread,
				{ kind: 'generic', label: 'User answered "Who?": "Board"' },
				status,
				'ask_user_question',
			)
		return thread
	}
	it('says it asked, in plain words, and never shows the raw call', () => {
		const running = toolTranscriptPresentation(call('pending'), key)
		expect(running?.label).toBe('Asking you a question')
		expect(running?.detailView).toBeUndefined()
		const done = toolTranscriptPresentation(call('completed'), key)
		expect(done?.label).toBe('Asked you a question')
		expect(done?.detailView).toBeUndefined()
		expect(toolTranscriptPresentation(call('failed'), key)?.label).toBe(
			'Couldn’t ask you a question',
		)
	})
})

describe('a message to a Pal from an ordinary conversation', () => {
	const call = (status: 'pending' | 'completed' | 'failed', label: string, callLabel?: string) => {
		let thread = start(
			{ kind: 'generic', label: callLabel ?? label, presentation: 'activity' },
			'send_pal_message',
		)
		if (status !== 'pending')
			thread = result(
				thread,
				{ kind: 'generic', label, presentation: 'activity' },
				status,
				'send_pal_message',
			)
		return thread
	}

	it('names the Pal while it runs, and says the message reached the inbox once it is sent', () => {
		expect(toolTranscriptPresentation(call('pending', 'Message to Review'), key)).toMatchObject({
			label: 'Messaging Review',
			state: 'running',
		})
		const sent = toolTranscriptPresentation(
			call('completed', 'Sent to Review’s inbox', 'Message to Review'),
			key,
		)
		expect(sent).toMatchObject({
			label: 'Messaged Review',
			tooltip: 'Sent to inbox',
			state: 'completed',
		})
		expect(sent?.detailView).toBeUndefined()
	})

	it('reads the Pal from the saved receipt label after the conversation is reloaded', () => {
		expect(
			toolTranscriptPresentation(call('completed', "Sent to Review's inbox"), key),
		).toMatchObject({ label: 'Messaged Review', tooltip: 'Sent to inbox' })
		expect(
			toolTranscriptPresentation(call('completed', 'Sent to Review’s inbox'), key)?.label,
		).toBe('Messaged Review')
		expect(toolTranscriptPresentation(call('completed', 'Message to Review'), key)?.label).toBe(
			'Messaged Review',
		)
	})

	it('does not claim the message was sent when it failed or was declined', () => {
		const failed = toolTranscriptPresentation(call('failed', 'Message to Review'), key)
		expect(failed).toMatchObject({ label: 'Couldn’t message Review', state: 'failed' })
		expect(failed?.tooltip).toBeUndefined()
		const declined = result(
			start({ kind: 'generic', label: 'Message to Review' }, 'send_pal_message'),
			{ kind: 'generic', label: 'Message to Review', declined: {} },
			'failed',
			'send_pal_message',
		)
		expect(toolTranscriptPresentation(declined, key)).toMatchObject({
			label: 'Declined message to Review',
			state: 'declined',
		})
	})

	it('leaves a Pal-to-Pal row, which names no Pal, as it was', () => {
		const row = toolTranscriptPresentation(
			result(
				start({ kind: 'generic', label: 'send_pal_message' }, 'send_pal_message'),
				{ kind: 'generic', label: 'send_pal_message' },
				'completed',
				'send_pal_message',
			),
			key,
		)
		expect(row?.label).toBe('send_pal_message')
		expect(row?.tooltip).toBeUndefined()
	})
})

describe('a generated image', () => {
	function finished(status: 'pending' | 'completed' | 'failed') {
		// The result view a tool without its own presenter gets: the whole output as a terminal view.
		const thread = result(
			start({ kind: 'generic', label: 'Generate image: a red fox' }, 'generate_image'),
			{ kind: 'terminal', output: 'Image generated and already shown to the person.' },
			status,
			'generate_image',
		)
		return toolTranscriptPresentation(thread, key)
	}

	it('is an image row, never a command', () => {
		expect(finished('completed')).toMatchObject({ kind: 'image', label: 'Generated an image' })
		expect(finished('completed')?.detailView).toBeUndefined()
		expect(finished('pending')).toMatchObject({ kind: 'image', label: 'Generating an image' })
		expect(finished('failed')).toMatchObject({ kind: 'image', label: 'Couldn’t generate an image' })
	})

	it('reads as "Generated an image" in the turn summary, beside a tool load', () => {
		const run = (kind: 'other' | 'image') => runActionOf({ kind, state: 'completed' })
		expect(actionRunLabel([run('image')], false)).toBe('Generated an image')
		expect(actionRunLabel([run('other'), run('image')], false)).toBe(
			'Used a tool, generated an image',
		)
		expect(actionRunLabel([run('image')], true)).toBe('Generating an image')
	})
})

it('keeps the task name on a running subagent row after the engine reports progress under the tool name', () => {
	let thread = start({ kind: 'generic', label: 'Review a.ts' }, 'Agent')
	for (const message of ['Starting delegated work', 'Running read', 'Writing a reply']) {
		thread = applyEvent(thread, {
			kind: 'update',
			sessionId: 'session',
			projectId: 'project',
			update: {
				kind: 'tool_call',
				toolCallId: 'call',
				title: 'Agent',
				status: 'pending',
				view: { kind: 'generic', label: 'Agent' },
				childSessionId: 'child',
				childStatus: 'running',
				progress: { message },
			},
		})
		expect(toolTranscriptPresentation(thread, key)).toMatchObject({
			kind: 'delegate',
			label: 'Running subagent Review a.ts',
		})
	}
})

it('labels a delegated child while waiting and after it stops', () => {
	const view = { kind: 'generic', label: 'Çalışma 🧪 東京' } as const
	const thread = start(view, 'Agent')
	expect(toolTranscriptPresentation(thread, key)).toMatchObject({
		kind: 'delegate',
		label: 'Running subagent Çalışma 🧪 東京',
	})
	const stopped = result(thread, view, 'failed', 'Agent')
	stopped.tools[key] = {
		...stopped.tools[key]!,
		facts: { kind: 'delegate', description: view.label, childStatus: 'canceled' },
	}
	expect(toolTranscriptPresentation(stopped, key)).toMatchObject({
		kind: 'delegate',
		label: 'Stopped subagent Çalışma 🧪 東京',
		statusLabel: 'Stopped',
	})
})

import {
	delegateRowLabel,
	delegateRowParts,
	isDelegateTool,
	messagedAgentLabel,
} from './tool-transcript-presentation.js'

it('words the subagent rows for running, done, failed and stopped, and the message rows', () => {
	expect(delegateRowLabel('Scan', 'running')).toBe('Running subagent Scan')
	expect(delegateRowLabel('Scan', 'completed')).toBe('Ran subagent Scan')
	expect(delegateRowLabel('Scan', 'failed')).toBe('Failed to run subagent Scan')
	expect(delegateRowLabel('Scan', 'completed', 'failed')).toBe('Failed to run subagent Scan')
	expect(delegateRowLabel('Scan', 'failed', 'canceled')).toBe('Stopped subagent Scan')
	expect(messagedAgentLabel('running')).toBe('Messaging agent')
	expect(messagedAgentLabel('completed')).toBe('Messaged agent')
	expect(messagedAgentLabel('failed')).toBe('Failed to message agent')
})

it('labels a send_message call as a message to an agent', () => {
	const thread = result(
		start({ kind: 'generic', label: 'Look at tests too' }, 'send_message'),
		{ kind: 'generic', label: 'Look at tests too' },
		'completed',
		'send_message',
	)
	expect(toolTranscriptPresentation(thread, key)).toMatchObject({ label: 'Messaged agent' })
})

it('splits a subagent row into the muted words and the task name, and keeps the name when stopped', () => {
	expect(delegateRowParts('Scan', 'completed')).toEqual({ verb: 'Ran subagent', title: 'Scan' })
	expect(delegateRowParts('Scan', 'running')).toEqual({ verb: 'Running subagent', title: 'Scan' })
	expect(delegateRowParts('Scan', 'completed', 'canceled')).toEqual({
		verb: 'Stopped subagent',
		title: 'Scan',
	})
	// The call that started a background agent is done, the agent is not.
	expect(delegateRowParts('Scan', 'completed', 'running')).toEqual({
		verb: 'Running subagent',
		title: 'Scan',
	})
})

it('takes a call that started an agent as a row of its own, and no other call', () => {
	expect(isDelegateTool({ title: 'Agent', status: 'pending' })).toBe(true)
	expect(isDelegateTool({ title: 'Agent', status: 'completed' })).toBe(false)
	expect(isDelegateTool({ title: 'x', status: 'completed', childSessionId: 'c' })).toBe(true)
	expect(isDelegateTool({ title: 'read', status: 'completed' })).toBe(false)
	expect(isDelegateTool(undefined)).toBe(false)
})

// The copy button puts the block on the clipboard: a cut line there would run as another command.
it('offers a declined command for copying only when the whole of it is known', () => {
	const whole = `rm -r build && ${'echo keep; '.repeat(30)}`.trim()
	const cut = `${whole.slice(0, 80)}…`
	const declined = result(
		start({ kind: 'generic', label: cut }, 'bash'),
		{ kind: 'generic', label: cut, declined: {} },
		'failed',
		'bash',
	)
	declined.tools[key] = { ...declined.tools[key]!, callView: undefined }
	const unknown = toolTranscriptPresentation(declined, key)
	expect(unknown?.state).toBe('declined')
	expect(unknown?.blockedCommand).toBeUndefined()
	declined.tools[key] = {
		...declined.tools[key]!,
		callView: { kind: 'generic', label: cut, facts: { kind: 'command', command: whole } },
	}
	expect(toolTranscriptPresentation(declined, key)?.blockedCommand).toBe(whole)
})

describe('plain row titles', () => {
	const done = (title: string, label?: string) =>
		result(
			start({ kind: 'generic', label: label ?? '' }, title),
			{ kind: 'generic', label: label ?? '' },
			'completed',
			title,
		)

	it('never shows a raw tool id as the headline', () => {
		for (const [id, shown] of [
			['stop_task', 'Stopped a background task'],
			['present_file', 'Showed a file'],
			['wait_for_job', 'Waited for a background task'],
			['mcp__notes__add_row', 'Used notes: add row'],
			['notes_add_row', 'Used a tool'],
		] as const) {
			const row = toolTranscriptPresentation(done(id), key)
			expect(row?.label).toBe(shown)
			expect(row?.label).not.toContain('_')
		}
	})

	it('names a declined call with a plain noun, not its id', () => {
		const declined = result(
			start({ kind: 'generic', label: 'x' }, 'present_file'),
			{ kind: 'generic', label: 'x', declined: {} },
			'failed',
			'present_file',
		)
		expect(toolTranscriptPresentation(declined, key)?.label).toBe('Declined showing a file')
		const screen = result(
			start({ kind: 'generic', label: 'x' }, 'computer_use'),
			{ kind: 'generic', label: 'x', declined: {} },
			'failed',
			'computer_use',
		)
		expect(toolTranscriptPresentation(screen, key)?.label).toBe('Declined using the screen')
		const unknown = result(
			start({ kind: 'generic', label: 'x' }, 'some_tool'),
			{ kind: 'generic', label: 'x', declined: {} },
			'failed',
			'some_tool',
		)
		expect(toolTranscriptPresentation(unknown, key)?.label).toBe('Declined that action')
		const connected = result(
			start({ kind: 'generic', label: 'x' }, 'mcp__a__b'),
			{ kind: 'generic', label: 'x', declined: {} },
			'failed',
			'mcp__a__b',
		)
		expect(toolTranscriptPresentation(connected, key)?.label).toBe('Declined a: b')
	})

	it('titles a command the model did not describe with a plain verb and keeps the command for the opened step', () => {
		const thread = result(
			start(
				{
					kind: 'terminal',
					command: 'git status --porcelain && pnpm -r build',
					output: '',
				} as ToolCallView,
				'bash',
			),
			{
				kind: 'terminal',
				command: 'git status --porcelain && pnpm -r build',
				output: '',
			} as ToolCallView,
			'completed',
			'bash',
		)
		const row = toolTranscriptPresentation(thread, key)
		expect(row?.label).toBe('Ran a command')
		expect(row?.tooltip).toContain('git status --porcelain')
	})
})

describe('where a command title puts its verb', () => {
	function shellRow(description: string, status: 'pending' | 'completed' | 'failed') {
		const view = { kind: 'terminal', command: 'echo x', output: '' } as const
		let thread = start(view, 'bash')
		if (status !== 'pending') thread = result(thread, view, status, 'bash')
		thread.tools[key] = {
			...thread.tools[key]!,
			facts: { kind: 'command', command: 'echo x', description },
		}
		return toolTranscriptPresentation(thread, key)
	}
	const muted = (row: ReturnType<typeof shellRow>) =>
		row?.verb && row.main ? row.main.slice(row.verb.start, row.verb.end) : null

	it('mutes the first word of an English title and the last of a Turkish one', () => {
		expect(muted(shellRow('Run the tests', 'completed'))).toBe('Ran')
		expect(muted(shellRow('Run the tests', 'pending'))).toBe('Running')
		expect(muted(shellRow('Testleri çalıştır', 'completed'))).toBe('çalıştırdı')
	})

	it('mutes nothing when no verb is known, and the failed order keeps its verb', () => {
		const unknown = shellRow('Syntax-check the package a source file', 'completed')
		expect(unknown?.verb).toBeNull()
		expect(unknown?.main).toBe('Syntax-check the package a source file')
		expect(muted(shellRow('Run the tests', 'failed'))).toBe('Run')
	})
})

describe('a project chat’s thread tools', () => {
	const words = (title: string, status: 'pending' | 'completed' | 'failed') => {
		const thread = result(
			start({ kind: 'terminal', output: 'Thread "a" started.' }, title),
			{ kind: 'terminal', output: 'Thread "a" started.' },
			status,
			title,
		)
		return toolTranscriptPresentation(thread, key)
	}
	it('says what each tool did to a thread, never "Ran a command"', () => {
		expect(words('start_thread', 'completed')?.label).toBe('Started a thread')
		expect(words('message_thread', 'completed')?.label).toBe('Asked a thread')
		expect(words('list_threads', 'completed')?.label).toBe('Listed threads')
		expect(words('read_thread', 'completed')?.label).toBe('Read a thread')
		expect(words('stop_thread', 'completed')?.label).toBe('Stopped a thread')
		expect(words('start_thread', 'pending')?.label).toBe('Starting a thread')
		expect(words('start_thread', 'failed')?.label).toBe('Couldn’t start a thread')
		expect(words('start_thread', 'completed')?.kind).toBe('thread')
	})
	it('gives any other thread tool its own row too', () => {
		expect(words('pause_thread', 'completed')).toMatchObject({
			kind: 'thread',
			label: 'Used a thread tool',
		})
	})
	it('counts each step in its own words, apart from commands', () => {
		const step = (title: string) => runActionOf(words(title, 'completed')!)
		const run = (...titles: string[]) => actionRunLabel(titles.map(step), false)
		expect(run('start_thread', 'start_thread')).toBe('Started 2 threads')
		expect(run('start_thread', 'start_thread', 'message_thread')).toBe(
			'Started 2 threads, asked a thread',
		)
		expect(run('read_thread', 'stop_thread')).toBe('Read a thread, stopped a thread')
		expect(run('list_threads')).toBe('Listed threads')
		expect(run('start_thread')).not.toMatch(/command/i)
		expect(actionRunLabel(['start_thread', 'start_thread'].map(step), true)).toBe(
			'Starting 2 threads',
		)
	})
})

describe('steps that work with web pages', () => {
	const rows = (calls: readonly (readonly [string, string, string])[]) => {
		let thread = start({ kind: 'generic', label: calls[0]?.[1] ?? '' }, calls[0]?.[0])
		thread = { ...thread, timeline: [], tools: {}, activeToolIds: [] }
		for (const [index, [title, called, output]] of calls.entries()) {
			const toolCallId = `web-${index}`
			for (const [status, view] of [
				['pending', { kind: 'generic', label: called, presentation: 'activity' }],
				// What the engine sends back for a tool with no view of its own.
				['completed', { kind: 'terminal', output }],
			] as const)
				thread = applyEvent(thread, {
					kind: 'update',
					sessionId: 'session',
					projectId: 'project',
					update: { kind: 'tool_call', toolCallId, title, status, view },
				})
		}
		thread.running = false
		return Object.keys(thread.tools).map((id) => toolTranscriptPresentation(thread, id)!)
	}

	it('names each by what the tool does, never as a command', () => {
		const shown = rows([
			['browser', 'Open https://www.example.com/watch', 'Page: https://www.example.com'],
			['open_url', 'https://www.example.com/watch?v=1', 'Opened it'],
			['open_url', 'https://docs.example.org/', 'Opened it'],
			['web_fetch', 'https://example.net/a', 'The page'],
		])
		expect(shown.map((row) => row.label)).toEqual([
			'Opened https://www.example.com/watch',
			'Opened example.com in your browser',
			'Opened docs.example.org in your browser',
			'Fetched example.net',
		])
		expect(actionRunLabel(shown.map(runActionOf), false)).toBe(
			'Used the browser, opened 2 pages in your browser, fetched a page',
		)
	})

	it('names a saved step, which keeps no call, from its tool', () => {
		for (const [title, label] of [
			['browser', 'Used the browser'],
			['open_url', 'Opened a page in your browser'],
			['web_fetch', 'Fetched a page'],
		] as const) {
			const thread = result(
				start({ kind: 'terminal', output: 'The result' }, title),
				{ kind: 'terminal', output: 'The result' },
				'completed',
				title,
			)
			thread.running = false
			thread.tools[key] = { ...thread.tools[key]!, callView: undefined }
			const row = toolTranscriptPresentation(thread, key)!
			expect(row.label).toBe(label)
			expect(actionRunLabel([runActionOf(row)], false)).toBe(label)
		}
	})

	it('keeps the words a saved step came with, and says when one was skipped', () => {
		for (const [title, saved, label] of [
			['browser_act', 'Click Confirm', 'Clicked Confirm'],
			['web_fetch', 'https://www.example.com/a', 'Fetched example.com'],
			['open_url', 'https://docs.example.org/', 'Opened docs.example.org in your browser'],
		] as const) {
			const view = { kind: 'generic', label: saved, presentation: 'activity' } as const
			const thread = result(start(view, title), view, 'completed', title)
			thread.running = false
			thread.tools[key] = { ...thread.tools[key]!, callView: undefined }
			const row = toolTranscriptPresentation(thread, key)!
			expect(row.label).toBe(label)
			expect(row.detailView).toBeUndefined()
		}
		const view = { kind: 'generic', label: 'Skipped browser', presentation: 'activity' } as const
		const thread = result(start(view, 'browser'), view, 'completed', 'browser')
		thread.running = false
		thread.tools[key] = {
			...thread.tools[key]!,
			callView: undefined,
			detailUnavailable: true,
			historicalStatus: 'skipped',
		}
		expect(toolTranscriptPresentation(thread, key)!.label).toBe('Skipped browser')
	})
})
