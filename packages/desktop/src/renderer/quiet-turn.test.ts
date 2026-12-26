import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AcpSessionUpdate } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { foldLabel, foldParts } from './transcript-motion.js'
import { Transcript } from './transcript.js'

const here = import.meta.dirname
const css = (name: string) => readFileSync(join(here, name), 'utf8')

function begin(): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go', at: 1000 }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
}
function update(thread: ThreadState, value: AcpSessionUpdate, at = 2000): ThreadState {
	return applyEvent(thread, { kind: 'update', sessionId: 's', projectId: 'p', update: value, at })
}
function command(thread: ThreadState, id: string, at: number): ThreadState {
	const view = { kind: 'terminal' as const, command: id, output: 'ok' }
	return update(
		update(
			thread,
			{ kind: 'tool_call', toolCallId: id, title: 'bash', status: 'pending', view },
			at,
		),
		{ kind: 'tool_call', toolCallId: id, title: 'bash', status: 'completed', view },
		at,
	)
}
function failedCommand(thread: ThreadState, id: string, at: number): ThreadState {
	const view = { kind: 'terminal' as const, command: id, output: 'no' }
	return update(
		update(
			thread,
			{ kind: 'tool_call', toolCallId: id, title: 'bash', status: 'pending', view },
			at,
		),
		{ kind: 'tool_call', toolCallId: id, title: 'bash', status: 'failed', view },
		at,
	)
}
function finished(thread: ThreadState): ThreadState {
	const answered = update(
		thread,
		{ kind: 'agent_message_chunk', text: 'Done.', messageId: 'a' },
		8000,
	)
	return applyEvent(update(answered, { kind: 'turn_ended', stopReason: 'end_turn' }, 9000), {
		kind: 'state',
		sessionId: 's',
		running: false,
		queued: [],
	})
}
const render = (thread: ThreadState) => renderToStaticMarkup(createElement(Transcript, { thread }))

describe('the fold line of a finished turn', () => {
	const two = () => finished(command(command(begin(), 'a', 3000), 'b', 4000))

	it('says what the work was, and keeps a short turn’s time in the tooltip', () => {
		expect(foldParts(two(), 1)).toEqual({ text: 'Ran 2 commands', took: '8s', sentence: true })
		expect(foldLabel(two(), 1)).toBe('Ran 2 commands · 8s')
		const html = render(two())
		expect(html).toContain('class="transcript-phase-text">Ran 2 commands<')
		expect(html).not.toContain('turn-activity-elapsed')
		expect(html).toMatch(/title="[^"]*Took 8s"/)
		expect(html).toContain('data-sentence=""')
	})
	it('shows the time on the line only for a turn of a minute or more', () => {
		const long = applyEvent(
			update(
				command(command(begin(), 'a', 3000), 'b', 4000),
				{ kind: 'turn_ended', stopReason: 'end_turn' },
				70_000,
			),
			{
				kind: 'state',
				sessionId: 's',
				running: false,
				queued: [],
			},
		)
		const parts = foldParts(long, 1)
		expect(parts).toMatchObject({ duration: '1m 9s', took: '1m 9s' })
	})

	it('draws the rows directly when its one group would say the same sentence again', () => {
		const html = render(two())
		expect(html).not.toContain('tool-run-trigger')
		expect(html).toContain('data-sole="true"')
		expect(html.match(/data-tool-call-id=/g)).toHaveLength(2)
	})

	it('does not draw the sentence twice when its one group only adds "1 failed"', () => {
		const html = render(finished(failedCommand(command(begin(), 'a', 3000), 'b', 4000)))
		expect(html).toContain('data-sole="true"')
		expect(html).not.toContain('tool-run-trigger')
		expect(html).not.toContain('1 failed')
	})

	it('gives each run that narration splits off its own line, saying nothing twice inside', () => {
		let thread = command(begin(), 'a', 3000)
		thread = update(
			thread,
			{ kind: 'agent_message_chunk', text: 'Next', phase: 'commentary', messageId: 'n' },
			3500,
		)
		thread = finished(command(command(thread, 'b', 4000), 'c', 5000))
		const html = render(thread)
		expect(html.match(/data-activity-turn/g)).toHaveLength(2)
		// The run of one command is its own line; the run of two keeps a sentence.
		expect(html).toContain('turn-activity-lone')
		expect(html).not.toContain('class="transcript-phase-text">Ran a command<')
		expect(html).toContain('class="transcript-phase-text">Ran 2 commands<')
		expect(html).not.toContain('tool-run-trigger')
	})

	it('draws one group, and no thought, where a thought falls inside a run', () => {
		let thread = command(command(begin(), 'a', 3000), 'b', 3200)
		thread = update(thread, { kind: 'agent_thought_chunk', text: 'Once more', blockId: 't' }, 3500)
		thread = finished(command(command(thread, 'c', 4000), 'd', 5000))
		const html = render(thread)
		expect(html.match(/data-activity-turn/g)).toHaveLength(1)
		expect(html).toContain('class="transcript-phase-text">Ran 4 commands<')
		expect(html).not.toContain('Once more')
		expect(html).not.toContain('tool-run-trigger')
		expect(html).toContain('data-sole="true"')
		expect([...html.matchAll(/data-tool-call-id="(\w)"/g)].map((found) => found[1])).toEqual([
			'a',
			'b',
			'c',
			'd',
		])
	})

	it('keeps the plain form for a turn that did not end well', () => {
		let thread = command(command(begin(), 'a', 3000), 'b', 4000)
		thread = applyEvent(update(thread, { kind: 'turn_ended', stopReason: 'cancelled' }, 9000), {
			kind: 'state',
			sessionId: 's',
			running: false,
			queued: [],
		})
		expect(foldParts(thread, 1).sentence).toBe(false)
		expect(foldLabel(thread, 1)).toBe('Stopped · 8s · 2 steps')
	})
})

describe('the look of a finished turn, as the styles say it', () => {
	const block = (source: string, selector: string) => {
		const at = source.indexOf(`${selector} {`)
		expect(at, selector).toBeGreaterThanOrEqual(0)
		return source.slice(at, source.indexOf('}', at))
	}

	// The open steps are indented lines (.changeset/one-object-one-surface.md; turn-tokens.test.ts).
	it('neither the closed fold nor the block it opens draws a rule or a box', () => {
		const motion = css('transcript-motion.css')
		expect(block(motion, '.normal-transcript .activity-trigger')).toContain('border-bottom: 0')
		expect(motion).not.toMatch(/\.normal-transcript \.activity-block \{[^}]*(border|background)/)
		expect(motion).not.toMatch(/\.activity-entries \{[^}]*border-bottom/)
	})

	it('inline code keeps its fill and loses its border; a file chip has a hover state', () => {
		const style = css('style.css')
		const code = block(style, '.chat-markdown :not(pre) > code')
		expect(code).toContain('background: var(--reply-code-fill)')
		// The fill is its own colour in both themes.
		expect(css('theme.css').match(/--reply-code-fill:/g)?.length).toBeGreaterThanOrEqual(2)
		expect(code).not.toContain('border:')
		expect(style).toContain('code:has(.message-file-link:hover)')
	})

	it("the person's message has 12 px corners and may take 85% of the column", () => {
		const bubble = block(
			css('transcript-rhythm.css'),
			'.normal-transcript .message.user > .message-bubble',
		)
		expect(bubble).toContain('max-width: var(--turn-message-share)')
		expect(bubble).toContain('border-radius: var(--turn-message-radius)')
		expect(bubble).toContain('padding: var(--turn-message-pad-y) var(--turn-message-pad-x)')
	})

	it('the fold sentence is as wide as its words, and the time shows on a screen with no hover', () => {
		const motion = css('transcript-motion.css')
		expect(block(motion, '.normal-transcript .activity-trigger[data-sentence]')).toContain(
			'width: max-content',
		)
		expect(motion).toMatch(
			/@media \(hover: none\) \{\s*\.normal-transcript \.message-time \{\s*opacity: 1;/,
		)
	})
})
