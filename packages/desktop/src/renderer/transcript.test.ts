import { readFileSync } from 'node:fs'
import type { AcpSessionUpdate } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { setTranscriptDetail } from './transcript-detail.js'
import { writingMessage } from './transcript-motion.js'
import { Transcript } from './transcript.js'
import { workDisclosureKey } from './workspace-presentation.js'

function started(at = 53000): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), {
			kind: 'prompt',
			sessionId: 'session',
			prompt: 'Check the workspace',
			at,
		}),
		{ kind: 'state', sessionId: 'session', running: true, queued: [] },
	)
}

function update(thread: ThreadState, value: AcpSessionUpdate, at?: number): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 'session',
		projectId: 'project',
		update: value,
		at,
	})
}

function render(thread: ThreadState): string {
	return renderToStaticMarkup(createElement(Transcript, { thread }))
}

function phaseLabels(html: string): string[] {
	return [...html.matchAll(/class="transcript-phase-text">([^<]*)</g)]
		.map((match) => match[1])
		.filter(Boolean)
}

function pendingCommand(thread = started()): ThreadState {
	return update(thread, {
		kind: 'tool_call',
		toolCallId: 'command',
		title: 'Read working directory',
		status: 'pending',
		view: {
			kind: 'terminal',
			command: 'pwd',
			output: 'Actual streamed output',
		},
	})
}

/** What a screen reader is told: the words of every polite live region that has any. */
const announced = (html: string) =>
	[...html.matchAll(/<output\b[^>]*aria-live="polite"[^>]*>([\s\S]*?)<\/output>/g)]
		.map(
			([, body = '']) =>
				/class="transcript-visually-hidden">([^<]*)</.exec(body)?.[1] ?? plain(body),
		)
		.filter(Boolean)

/** Without the heading a screen reader meets at each message, which repeats its first words. */
const seen = (html: string) => html.replace(/<h2 [^>]*data-turn-heading[^>]*>.*?<\/h2>/g, '')

/** Whether each work line is open. An action's own row has a disclosure of its own. */
const lineOpen = (html: string) =>
	[...html.matchAll(/<button\b[^>]*class="activity-trigger"[^>]*>/g)].map(
		([button]) => /aria-expanded="(\w+)"/.exec(button)?.[1],
	)

function ranCommand(thread: ThreadState, id: string): ThreadState {
	const pending = update(thread, {
		kind: 'tool_call',
		toolCallId: id,
		title: 'bash',
		status: 'pending',
		view: { kind: 'terminal', command: 'ls', output: '' },
	})
	return update(pending, {
		kind: 'tool_call',
		toolCallId: id,
		title: 'bash',
		status: 'completed',
		view: { kind: 'terminal', command: 'ls', output: 'a' },
	})
}

beforeEach(() => {
	vi.spyOn(Date, 'now').mockReturnValue(100000)
})
afterEach(() => {
	vi.restoreAllMocks()
	setTranscriptDetail('commands')
})

/** The words a person reads: a row's verb sits in its own element, so tags are not part of a phrase. */
const plain = (html: string) => html.replace(/<[^>]+>/g, '')

describe('single live transcript status', () => {
	it('shows two earlier-message lookups once in the work rail and a distinct hosted web search', () => {
		let thread = started()
		for (const [id, query] of [
			['lookup-a', 'web_search'],
			['lookup-b', 'flexprice'],
		] as const) {
			thread = update(thread, {
				kind: 'tool_call',
				toolCallId: id,
				title: 'search_conversation',
				status: 'pending',
				view: { kind: 'generic', label: query },
			})
			thread = update(thread, {
				kind: 'tool_call',
				toolCallId: id,
				title: 'search_conversation',
				status: 'completed',
				view: { kind: 'terminal', output: '' },
			})
		}
		thread = update(thread, {
			kind: 'tool_call',
			toolCallId: 'provider-hosted-web-search:2:provider-id',
			title: 'Web search',
			status: 'completed',
			view: { kind: 'generic', label: 'Web search: H100 price · 10 sources' },
		})
		const live = render(thread)
		expect(plain(live)).toContain('Checked earlier messages')
		expect(plain(live)).toContain('Searched the web')
		expect(live).not.toContain('Actions completed')
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		expect(phaseLabels(render(thread))).toEqual(['Checked earlier messages, searched the web'])
	})

	it('offers message actions for settled assistant rows only', () => {
		const action = vi.fn((_message: ChatMessage, _key: string) =>
			createElement('button', { type: 'button' }, 'Listen'),
		)
		const draw = (thread: ThreadState) =>
			renderToStaticMarkup(createElement(Transcript, { thread, renderMessageAction: action }))
		const pending = update(started(), {
			kind: 'agent_message_chunk',
			messageId: 'answer',
			text: 'Draft answer',
		})
		expect(draw(pending)).not.toContain('Listen')
		expect(action).not.toHaveBeenCalled()
		const completed = update(pending, {
			kind: 'agent_message',
			status: 'completed',
			messageId: 'answer',
			content: 'Draft answer',
			stopReason: 'end_turn',
		})
		expect(draw(completed)).not.toContain('Listen')
		const settled = update(completed, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		expect(draw(settled)).toContain('Listen')
		expect(action).toHaveBeenCalledOnce()
		expect(action.mock.calls[0]?.[0].role).toBe('assistant')
	})
	it('keeps reply actions outside commentary, reasoning and tool details', () => {
		const action = vi.fn((message: ChatMessage) =>
			createElement('button', { type: 'button' }, `Copy ${message.text}`),
		)
		let thread = update(started(), {
			kind: 'agent_message',
			messageId: 'progress',
			status: 'completed',
			stopReason: 'tool_use',
			content: 'Checking the source.',
			textParts: [
				{
					id: 'progress-text',
					phase: 'commentary',
					text: 'Checking the source.',
				},
			],
		})
		thread = update(thread, {
			kind: 'agent_thought_chunk',
			blockId: 'thought',
			text: 'Compare the recorded details.',
		})
		thread = update(thread, {
			kind: 'tool_call',
			toolCallId: 'check',
			title: 'Read working directory',
			status: 'completed',
			view: { kind: 'terminal', command: 'pwd', output: 'workspace' },
		})
		thread = update(thread, {
			kind: 'agent_message',
			messageId: 'reply',
			status: 'completed',
			content: 'The source is ready.',
			textParts: [
				{
					id: 'reply-text',
					phase: 'final_answer',
					text: 'The source is ready.',
				},
			],
			stopReason: 'end_turn',
		})
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		const html = renderToStaticMarkup(
			createElement(Transcript, { thread, renderMessageAction: action }),
		)
		expect(action).toHaveBeenCalledOnce()
		expect(action.mock.calls[0]?.[0].text).toBe('The source is ready.')
		expect(html).toContain('Copy The source is ready.')
		expect(html).not.toContain('Copy Checking the source.')
	})
	it('renders steering after prior commentary and action within the same turn', () => {
		let thread = started()
		thread = update(thread, {
			kind: 'agent_message_chunk',
			text: 'Prior commentary',
			phase: 'commentary',
			messageId: 'before',
		})
		thread = update(thread, {
			kind: 'tool_call',
			toolCallId: 'check',
			title: 'Check workspace',
			status: 'completed',
			view: { kind: 'terminal', command: 'pwd', output: 'workspace' },
		})
		thread = applyEvent(thread, {
			kind: 'live-input',
			sessionId: 'session',
			inputId: 'steer',
			prompt: 'Steer now',
			status: 'unknown',
		})
		thread = update(thread, {
			kind: 'agent_message_chunk',
			// Ends its sentence: a word still arriving is not drawn yet.
			text: 'Following answer.',
			messageId: 'after',
		})
		thread = applyEvent(thread, {
			kind: 'live-input',
			sessionId: 'session',
			inputId: 'steer',
			prompt: 'Steer now',
			status: 'delivered',
		})
		const html = seen(render(thread))
		const prior = html.indexOf('Prior commentary')
		const action = html.indexOf('data-tool-call-id="check"')
		const steering = html.indexOf('Steer now')
		const following = html.indexOf('Following answer')
		expect(prior).toBeGreaterThan(-1)
		expect(action).toBeGreaterThan(prior)
		expect(steering).toBeGreaterThan(action)
		expect(following).toBeGreaterThan(steering)
		expect(html.match(/Steer now/g)).toHaveLength(1)
		expect(html.match(/data-transcript-turn="1"/g)).toHaveLength(1)
	})
	it('assigns one timed header to the latest work segment after live steering', () => {
		let thread = ranCommand(
			update(started(), {
				kind: 'agent_message_chunk',
				text: 'First check',
				phase: 'commentary',
				messageId: 'first',
			}),
			'one',
		)
		thread = ranCommand(thread, 'also')
		for (const status of ['unknown', 'delivered'] as const)
			thread = applyEvent(thread, {
				kind: 'live-input',
				sessionId: 'session',
				inputId: 'steer',
				prompt: 'Check again',
				status,
			})
		thread = pendingCommand(
			ranCommand(
				update(thread, {
					kind: 'agent_message_chunk',
					text: 'Second check',
					phase: 'commentary',
					messageId: 'second',
				}),
				'two',
			),
		)
		const live = seen(render(thread))
		// The earlier run says what it did; only the newest carries the step and the clock.
		expect(phaseLabels(live)).toEqual(['Ran 2 commands', 'Running a command', 'Running a command'])
		expect(live.match(/class="turn-activity-elapsed"/g)).toHaveLength(1)
		expect(live).toContain('aria-label="Running a command for 47s"')
		for (const note of ['First check', 'Check again', 'Second check'])
			expect(live.split(note), note).toHaveLength(2)
		expect(live.indexOf('First check')).toBeLessThan(live.indexOf('Check again'))
		expect(live.indexOf('Check again')).toBeLessThan(live.indexOf('Second check'))
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		// Each run keeps its own line now that the reply has ended.
		const ended = render(thread)
		expect(phaseLabels(ended).filter((label) => label.startsWith('Ran 2 commands'))).toHaveLength(2)
		expect(ended).not.toContain('turn-activity-lone')
	})
	it('keeps one timed line with the step in the kernel\u2019s words while a tool runs', () => {
		const thread = pendingCommand(ranCommand(started(), 'first'))
		const before = structuredClone(thread)
		const html = render(thread)
		// The line's words are hidden from a screen reader, so the row under it says them, out of sight.
		expect(phaseLabels(html)).toEqual(['Running a command', 'Running a command'])
		expect(announced(html)).toEqual(['Running a command'])
		expect(html).toContain('aria-label="Running a command for 47s"')
		// The work is behind the line, not open under it.
		expect(html).toContain('aria-expanded="false"')
		expect(html).toContain('class="working-mark live-mark" data-state="running"')
		expect(html).toContain('class="turn-activity-elapsed">· 47s</span>')
		expect(html).toContain('transcript-status-only')
		expect(html).not.toContain('class="working-elapsed"')
		expect(plain(html)).toContain('Running a command')
		expect(thread).toEqual(before)
	})

	it('puts no header over a single running step: its row carries the clock', () => {
		const html = render(pendingCommand())
		expect(html).toContain('turn-activity-lone')
		expect(lineOpen(html)).toEqual([])
		expect(phaseLabels(html)).toEqual(['Running a command'])
		expect(announced(html)).toEqual(['Running a command'])
		expect(html.match(/class="turn-activity-elapsed"[^>]*>· 47s</g)).toHaveLength(1)
		expect(html).not.toContain('class="working-elapsed"')
	})

	it('says a failed action on the closed line, opens nothing for it, and announces it', () => {
		const before = pendingCommand(ranCommand(started(), 'first'))
		const failed = update(before, {
			kind: 'tool_call',
			toolCallId: 'command',
			title: 'Read working directory',
			status: 'failed',
			view: { kind: 'terminal', command: 'pwd', output: 'no such directory' },
		})
		const html = render(failed)
		expect(lineOpen(html)).toEqual(['false'])
		// The failure opens nothing that was shut while the step was still going.
		const opened = (page: string) => page.match(/aria-expanded="true"/g)?.length ?? 0
		expect(opened(html)).toBe(opened(render(before)))
		expect(html).toContain('aria-label="Working for 47s. 1 command failed"')
		expect(announced(html)).toEqual(['Working', '1 command failed'])
		// Nothing has gone wrong yet: nothing says so.
		expect(render(before)).not.toContain('command failed')
	})

	it('says Thinking on the line, never the headline, and keeps the thought behind it', () => {
		let thread = update(started(), {
			kind: 'agent_message_chunk',
			text: 'Inspecting the workspace',
			phase: 'commentary',
			messageId: 'commentary',
		})
		thread = update(thread, {
			kind: 'agent_thought_chunk',
			text: '**Comparing the public results**\n\nThe rows differ.',
			blockId: 'thought',
		})
		// The default view draws no thought; the status line still says that one is being had.
		const usual = seen(render(thread))
		expect(phaseLabels(usual)).toEqual(['Thinking'])
		expect(announced(usual)).toEqual(['Thinking'])
		expect(usual).not.toContain('The rows differ.')
		setTranscriptDetail('everything')
		const html = seen(render(thread))
		expect(phaseLabels(html)).toEqual(['Thinking', 'Thinking'])
		expect(announced(html)).toEqual(['Thinking'])
		expect(html).toContain('aria-label="Thinking for 47s"')
		// Everything is the view that shows the work open.
		expect(lineOpen(html)).toEqual(['true'])
		// What the model wrote is in view; the thought keeps its own row, inside the fold.
		const panel = html.indexOf('data-slot="collapsible-panel"')
		expect(html.split('Inspecting the workspace')).toHaveLength(2)
		expect(html.indexOf('Inspecting the workspace')).toBeLessThan(panel)
		expect(html.indexOf('Comparing the public results')).toBeGreaterThan(panel)
		expect(html.match(/Comparing the public results/g)).toHaveLength(1)
		expect(html.indexOf('The rows differ.')).toBeGreaterThan(panel)
		expect(html).toContain('data-transcript-phase="thinking"')
		expect(html).toContain('working transcript-status-only')
		expect(html).not.toContain('class="working-elapsed"')
	})

	it('draws the reasoning row in place once something newer arrives, with no status line', () => {
		let thread = update(started(), {
			kind: 'agent_thought_chunk',
			text: '**Planning the change**\n\nThe notes ask for roomier rows.',
			blockId: 'thought',
		})
		thread = pendingCommand(thread)
		expect(render(thread)).not.toContain('data-reasoning-id')
		setTranscriptDetail('everything')
		const html = render(thread)
		expect(html).toContain('data-reasoning-id')
		expect(html).toContain('The notes ask for roomier rows.')
		expect(html).not.toContain('stage-line')
		expect(html.match(/Planning the change/g)).toHaveLength(1)
	})

	it('shows the narration being written once, marked as streaming, and no status line beside it', () => {
		const thread = update(started(), {
			kind: 'agent_message_chunk',
			text: 'I will read the notes, then update the styles.',
			phase: 'commentary',
			messageId: 'commentary',
		})
		const html = seen(render(thread))
		expect(html.match(/I will read the notes, then update the styles\./g)).toHaveLength(1)
		expect(html).toContain('data-streaming=""')
		expect(html).not.toContain('stage-line')
	})

	it('says Working in a gap after an action finished, announced once', () => {
		const thread = update(pendingCommand(ranCommand(started(), 'first')), {
			kind: 'tool_call',
			toolCallId: 'command',
			title: 'Read working directory',
			status: 'completed',
			view: { kind: 'terminal', command: 'pwd', output: '/work' },
		})
		const html = render(thread)
		expect(phaseLabels(html)).toEqual(['Working', 'Working'])
		expect(html).not.toContain('stage-line')
		expect(announced(html)).toEqual(['Working'])
		expect(html).not.toContain('data-streaming')
	})

	it('keeps motion off for reduced-motion readers, and never shimmers text being written', () => {
		const css = readFileSync(new URL('./transcript-motion.css', import.meta.url), 'utf8')
		expect(css).not.toContain('[data-streaming]')
		const reduced = [
			...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{\n[\s\S]*?\n\}\n/g),
		]
			.map(([rule]) => rule.replace(/\s+/g, ' '))
			.join(' ')
		const stopped = (selector: string, declaration: string) =>
			expect(reduced).toMatch(
				new RegExp(
					`:root:not\\(\\[data-motion="full"\\]\\) \\.normal-transcript ${selector}[^{}]*\\{ ${declaration}`,
				),
			)
		// Folds open at once and a message on its way stops breathing.
		stopped('\\[data-slot="collapsible-panel"\\]', 'transition: none')
		stopped('\\.message\\.user\\.sending > \\.message-bubble', 'animation: none')
		// The working mark's dots stop too: they hold still.
		const rhythm = readFileSync(new URL('./transcript-rhythm.css', import.meta.url), 'utf8')
		const mark = rhythm.slice(
			rhythm.indexOf(
				'@media (prefers-reduced-motion: reduce) {\n\t:root:not([data-motion="full"]) .normal-transcript .working-mark > i',
			),
		)
		expect(mark).toContain('animation: none')
	})

	it('shows no stage line once the answer has started', () => {
		const thread = update(
			update(started(), {
				kind: 'agent_message_chunk',
				text: 'Looking around.',
				phase: 'commentary',
				messageId: 'commentary',
			}),
			{ kind: 'agent_message_chunk', text: 'Here is the answer.', messageId: 'answer' },
		)
		expect(render(thread)).not.toContain('stage-line')
	})

	it('shows real waiting separately from the timed work header and pending action', () => {
		const thread = applyEvent(pendingCommand(), {
			kind: 'permission',
			request: {
				id: 'approval',
				sessionId: 'session',
				projectId: 'project',
				calls: [],
			},
		})
		const html = render(thread)
		// One amber line names what is waited on; the live region keeps the words for assistive technology.
		expect(phaseLabels(html)).toEqual(['Waiting for you', 'Waiting for you'])
		expect(announced(html)).toEqual(['Waiting for you'])
		expect(html).toContain('class="working-mark live-mark" data-state="waiting"')
		expect(html).toContain('data-transcript-phase="waiting"')
		expect(html).not.toContain('stage-line')
		expect(html).not.toContain('class="working-elapsed"')
		expect(plain(html)).toContain('Running a command')
	})

	it('retains actual Thinking without an empty disclosure or invented public body for private reasoning', () => {
		const thread = update(started(), {
			kind: 'agent_thought_chunk',
			text: '',
			blockId: 'private-thought',
		})
		const before = structuredClone(thread)
		const html = render(thread)
		expect(thread.activeReasoningId).toBe('1:private-thought')
		expect(phaseLabels(html)).toEqual(['Thinking'])
		expect(html).not.toContain('turn-activity')
		expect(html).not.toContain('data-reasoning-id')
		expect(html).toContain('data-transcript-phase="thinking"')
		expect(html).toContain('class="working-elapsed"')
		expect(thread).toEqual(before)
	})

	it('keeps the settled work disclosure collapsed before its final answer', () => {
		let thread = ranCommand(
			update(started(), {
				kind: 'agent_message_chunk',
				text: 'Checking the evidence',
				phase: 'commentary',
				messageId: 'update',
			}),
			'check',
		)
		thread = update(thread, {
			kind: 'agent_message',
			status: 'completed',
			messageId: 'answer',
			content: 'Final answer is ready',
			stopReason: 'end_turn',
		})
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		const html = seen(render(thread))
		// One step: its closed row is the line, and no other line stands over it.
		expect(phaseLabels(html)).toEqual([])
		expect(html).toContain('turn-activity-lone')
		expect(html).toMatch(/data-tool-call-id="check"[^>]*>(?:(?!<\/button>).)*aria-expanded="false"/)
		// The note stays in view above the step.
		expect(html.split('Checking the evidence')).toHaveLength(2)
		expect(html.indexOf('Checking the evidence')).toBeLessThan(
			html.indexOf('data-tool-call-id="check"'),
		)
		expect(html.indexOf('Final answer is ready')).toBeGreaterThan(
			html.indexOf('data-tool-call-id="check"'),
		)
	})

	it('draws no work line for a settled turn that took no step, only notes', () => {
		let thread = update(started(), {
			kind: 'agent_message_chunk',
			text: 'Checking the evidence',
			phase: 'commentary',
			messageId: 'update',
		})
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		const html = seen(render(thread))
		expect(html).toContain('Checking the evidence')
		expect(html).not.toContain('turn-activity')
	})

	it('restores only an explicit disclosure choice and preserves the live/settled defaults', () => {
		const live = pendingCommand(ranCommand(started(), 'first'))
		const key = workDisclosureKey(1, 'tool-1:first')
		expect(key).toBeDefined()
		const draw = (thread: ThreadState, choice?: boolean) =>
			lineOpen(
				renderToStaticMarkup(
					createElement(Transcript, {
						thread,
						workDisclosures: choice === undefined ? {} : { [key!]: choice },
						onWorkDisclosureChange: vi.fn(),
					}),
				),
			)
		// The work waits behind the line while it runs; a choice the person made wins either way.
		expect(draw(live)).toEqual(['false'])
		expect(draw(live, true)).toEqual(['true'])
		let settled = update(live, { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		settled = applyEvent(settled, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		// A single step is its own line. Having opened the line says nothing about the step's
		// output; what the person chose on the step itself is kept.
		settled = update(pendingCommand(), { kind: 'turn_ended', stopReason: 'end_turn' }, 100000)
		settled = applyEvent(settled, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		const stepKey = workDisclosureKey(1, 'step:tool-1:command')!
		const row = (choices: Record<string, boolean> = {}) =>
			renderToStaticMarkup(
				createElement(Transcript, {
					thread: settled,
					workDisclosures: choices,
					onWorkDisclosureChange: vi.fn(),
				}),
			).match(/data-tool-call-id="command"[^>]*>(?:(?!<\/button>).)*?aria-expanded="(\w+)"/)?.[1]
		expect(row()).toBe('false')
		expect(row({ [key!]: true })).toBe('false')
		expect(row({ [stepKey]: true })).toBe('true')
	})

	it('does not create details from an empty commentary event', () => {
		const thread = update(started(), {
			kind: 'agent_message_chunk',
			text: '',
			phase: 'commentary',
			messageId: 'empty-commentary',
		})
		const html = render(thread)
		expect(phaseLabels(html)).toEqual(['Working'])
		expect(html).not.toContain('turn-activity')
	})

	it('retains a completed historical work divider alongside the current single live status', () => {
		setTranscriptDetail('everything')
		let thread = update(started(1000), {
			kind: 'agent_thought_chunk',
			text: 'Earlier public work',
		})
		thread = update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 6000)
		thread = applyEvent(thread, {
			kind: 'prompt',
			sessionId: 'session',
			prompt: 'Next check',
			at: 53000,
		})
		thread = pendingCommand(thread)
		const html = render(thread)
		// The step running now is a single one: its row, then the status line.
		expect(phaseLabels(html)).toEqual(['Worked for 5s', 'Running a command'])
		expect(html).toContain('data-activity-turn="1"')
		expect(html).toContain('data-activity-turn="2"')
		expect(announced(html)).toEqual(['Running a command'])
	})

	it.each([
		['end_turn', undefined, undefined],
		['cancelled', undefined, 'Stopped · 47s · 1 step'],
		['cancelled', 'paused', 'Paused · 47s · 1 step'],
		['cancelled', 'structured_output_failed', 'Work incomplete · 47s · 1 step'],
	] as const)('keeps truthful settled work labels for %s/%s', (stopReason, reason, label) => {
		let thread = update(pendingCommand(), { kind: 'turn_ended', stopReason, reason }, 100000)
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		const html = render(thread)
		// A reply that ended well names its one step by the step's own row.
		expect(phaseLabels(html)).toEqual(label ? [label] : [])
		expect(html.includes('turn-activity-lone')).toBe(!label)
		expect(html).not.toContain('Work details')
		expect(announced(html)).toEqual([])
	})
})

describe('sent attachments and date separators', () => {
	const image = (preview?: string) => ({
		id: 'img',
		name: 'shot.png',
		kind: 'image' as const,
		size: 2048,
		mediaType: 'image/png',
		...(preview ? { preview } : {}),
	})
	const withMessages = (messages: ChatMessage[]): ThreadState => {
		const thread = emptyThread()
		thread.messages = messages
		thread.timeline = messages.map((_, index) => ({ kind: 'message', index, turn: index + 1 }))
		thread.turn = messages.length
		return thread
	}
	it('renders attachments above the bubble and no bubble for an attachment-only message', () => {
		const html = render(
			withMessages([
				{ role: 'user', text: 'Look at this', attachments: [image('data:image/png;base64,AA==')] },
				{ role: 'user', text: '', attachments: [image('data:image/png;base64,AA==')] },
			]),
		)
		const [first, second] = html.split('data-message-role="user"').slice(1)
		expect(first?.indexOf('attachment-cards')).toBeLessThan(first?.indexOf('message-text') ?? 0)
		expect(second).toContain('attachment-cards')
		expect(second).not.toContain('message-text')
	})
	it('holds a spinner box while delivery is pending and names the file without a preview afterwards', () => {
		const pending = render(
			withMessages([{ role: 'user', text: '', status: 'pending', attachments: [image()] }]),
		)
		expect(pending).toContain('data-attachment-state="pending"')
		expect(pending).toContain('Loading preview')
		const evicted = render(withMessages([{ role: 'user', text: 'x', attachments: [image()] }]))
		expect(evicted).toContain('data-attachment-state="no-preview"')
		expect(evicted).toContain('No preview for this file')
		expect(evicted).not.toContain('Preview unavailable')
	})
	it('puts a date separator before the first known time and after a long gap, not for unknown times', () => {
		const known = (hour: number) => ({
			at: new Date(2026, 7, 6, hour).getTime(),
			source: 'host' as const,
		})
		const html = render(
			withMessages([
				{ role: 'user', text: 'a' },
				{ role: 'user', text: 'b', time: known(9) },
				{ role: 'user', text: 'c', time: known(10) },
				{ role: 'user', text: 'd' },
				{ role: 'user', text: 'e', time: known(18) },
			]),
		)
		expect(html.match(/transcript-date-separator/g)).toHaveLength(2)
		expect(html.indexOf('transcript-date-separator')).toBeGreaterThan(html.indexOf('>a<'))
		expect(html.indexOf('transcript-date-separator')).toBeLessThan(html.indexOf('>b<'))
		expect(
			renderToStaticMarkup(
				createElement(Transcript, {
					thread: withMessages([{ role: 'user', text: 'b', time: known(9) }]),
					dateSeparators: false,
				}),
			),
		).not.toContain('transcript-date-separator')
	})
})

describe('a reply while it is written', () => {
	const writing = () =>
		update(started(), { kind: 'agent_message_chunk', text: 'Writing now.', messageId: 'a' })

	it('marks only its own turn busy', () => {
		const html = render(writing())
		expect(html.match(/aria-busy="true"/g)).toHaveLength(1)
		expect(html).toMatch(/class="transcript-turn"[^>]*aria-busy="true"/)
		const ended = applyEvent(writing(), {
			kind: 'state',
			sessionId: 'session',
			running: false,
			queued: [],
		})
		expect(render(ended)).not.toContain('aria-busy="true"')
	})

	it('is the message paced only while nothing follows its words', () => {
		expect(writingMessage(writing())).toEqual({ index: 1, done: false })
		expect(writingMessage(pendingCommand(writing()))).toBeUndefined()
		expect(writingMessage(emptyThread())).toBeUndefined()
	})

	it('is no longer paced once the request is tried again or a correction is delivered', () => {
		const retrying = update(
			writing(),
			{ kind: 'provider_retry', delayMs: 30_000, attempt: 1, maxRetries: 3 } as AcpSessionUpdate,
			60_000,
		)
		expect(writingMessage(retrying)).toBeUndefined()
		const said = (status: 'pending' | 'delivered') => (thread: ThreadState) =>
			applyEvent(thread, {
				kind: 'live-input',
				sessionId: 'session',
				inputId: 'i',
				prompt: 'No, the other one',
				status,
			})
		const waiting = said('pending')(writing())
		// A message only waiting to be read holds nothing up.
		expect(writingMessage(waiting)).toEqual({ index: 1, done: false })
		expect(writingMessage(said('delivered')(waiting))).toBeUndefined()
	})
})
