import type { Citation } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { marksByBlock } from './citation-marks.js'
import { Transcript } from './transcript.js'

const A = 'https://example.org/a'
const B = 'https://other.test/b'
const cite = (url: string, title: string, answerOffset?: number): Citation => ({
	citedText: 'passage',
	documentIndex: 0,
	sourceKind: 'web',
	url,
	title,
	location: { kind: 'web' },
	...(answerOffset === undefined ? {} : { answerOffset }),
})

/** A reply as the window holds it: still being written, or over. */
function replied(text: string, citations: Citation[], over = true): ThreadState {
	let thread = applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'news?' }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
	thread = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: {
			kind: 'agent_message',
			status: 'completed',
			messageId: 'reply',
			content: text,
			citations,
			stopReason: 'end_turn',
		},
	})
	if (!over) return thread
	thread = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: { kind: 'turn_ended', stopReason: 'end_turn' },
	})
	return applyEvent(thread, { kind: 'state', sessionId: 's', running: false, queued: [] })
}

const draw = (thread: ThreadState) =>
	renderToStaticMarkup(createElement(Transcript, { thread })).replace(
		/<h2 [^>]*data-turn-heading[^>]*>.*?<\/h2>/g,
		'',
	)
const listed = (html: string) =>
	/<section class="reply-sources".*?<\/section>/s.exec(html)?.[0] ?? ''
const count = (html: string, part: string) => html.split(part).length - 1

const text = `The first thing happened.\n\nThe second did too.\n\nSources:\n- ${A}\n- ${B}`
const citations = [cite(A, 'First page', 0), cite(B, 'Second page', text.indexOf('The second'))]

describe('a reply that cites pages', () => {
	it('names each in the numbered list and in a pill at its passage, and nowhere else', () => {
		const html = draw(replied(text, citations))
		const paragraphs = [...html.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map((match) => match[1] ?? '')
		expect(paragraphs[0]).toMatch(/happened\..*class="citation-pill".*example\.org/s)
		expect(paragraphs[0]).not.toContain('other.test')
		expect(paragraphs[1]).toMatch(/did too\..*class="citation-pill".*other\.test/s)
		// The closing list of addresses and its label are not drawn.
		expect(html).not.toContain('Sources:')
		expect(count(html, `href="${A}"`)).toBe(2)
		expect(count(html, `href="${B}"`)).toBe(2)
		// Under the reply there is the list alone.
		expect(listed(html)).toContain('reply-sources-list')
		expect(listed(html)).not.toContain('citation-pill')
	})

	it('shows the list alone where no citation says which passage it is for', () => {
		const html = draw(replied(text, [cite(A, 'First page'), cite(B, 'Second page')]))
		expect(html).not.toContain('class="citation-pill"')
		expect(count(html, `href="${A}"`)).toBe(1)
		expect(listed(html)).toContain('First page')
	})

	it('changes nothing while the reply can still grow', () => {
		const html = draw(replied(text, citations, false))
		expect(html).toContain('Sources:')
		expect(html).not.toContain('class="citation-pill"')
		expect(listed(html)).toBe('')
	})

	it('keeps a closing list that says more than the addresses', () => {
		const said = `It happened.\n\n- ${A} (the older account)`
		expect(draw(replied(said, [cite(A, 'First page')]))).toContain('the older account')
	})

	it('puts the pill of a table row in its last cell and of a list item in the item', () => {
		const table = '| shop | price |\n| --- | --- |\n| one | 10 |\n| two | 12 |\n\n- a last word'
		const html = draw(
			replied(table, [
				cite(A, 'First page', table.indexOf('| two')),
				cite(B, 'Second page', table.indexOf('a last word')),
			]),
		)
		expect(html).toMatch(/12 <span class="citation-marks">(?:(?!<\/td>).)*example\.org/s)
		expect(html).toMatch(/<li[^>]*>a last word <span class="citation-marks">/s)
	})
})

it('hands each block of a long reply its own marks, counted from its start', () => {
	const whole = 'One.\n\nTwo.\n\nThree.'
	const blocks = [{ start: 0 }, { start: 6 }, { start: 12 }]
	expect(
		marksByBlock(whole, blocks, [
			{ at: 4, numbers: [1] },
			{ at: 12, numbers: [2, 3] },
			{ at: 400, numbers: [4] },
		]),
	).toEqual([undefined, '0:1', '0:2,3'])
})
