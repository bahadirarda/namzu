import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Decision } from './decision-model.js'
import { DecisionRow } from './decision-row.js'

const render = (label: string, decision: Decision) =>
	renderToStaticMarkup(
		createElement(DecisionRow, { toolCallId: 'q', state: 'completed', label, decision }),
	)

describe('an answered question', () => {
	it('is a card with the question and the chosen answer, named by the old line', () => {
		const html = render('You answered a question', {
			kind: 'questions',
			answered: true,
			items: [{ question: 'Which should go first?', header: 'Order', picked: 'The engine' }],
		})
		expect(html).toContain('role="group" aria-label="You answered a question"')
		expect(html).not.toContain('tool-label')
		expect(html).toContain('<dt>Which should go first?</dt>')
		expect(html).toMatch(/<dd class="decision-choice"><span>The engine<\/span><svg[^>]*aria-hidden/)
	})

	it('fills and checks nothing when there are several, and keeps what was left open', () => {
		const html = render('You answered 1 of 2 questions', {
			kind: 'questions',
			answered: true,
			items: [
				{ question: 'Which checks?', header: 'Checks', picked: 'Lint, Types' },
				{ question: 'Anything else?', unanswered: true },
			],
		})
		expect(html).toContain('<dt>Checks: Which checks?</dt><dd>Lint, Types</dd>')
		expect(html).toContain('<dd class="decision-note">Not answered</dd>')
		expect(html).not.toContain('decision-choice')
		expect(html).not.toContain('<svg')
	})

	it('puts no check on an answer the person wrote themselves', () => {
		const html = render('You answered a question', {
			kind: 'questions',
			answered: true,
			items: [{ question: 'How many?', own: '3', unit: 'days' }],
		})
		expect(html).toContain('3 days')
		expect(html).not.toContain('decision-choice')
		expect(html).not.toContain('<svg')
	})

	it('leaves a question nobody answered as its line, with no card', () => {
		const html = render('Stopped before you answered', {
			kind: 'questions',
			items: [{ question: 'Which should go first?' }],
		})
		expect(html).toContain('<span class="tool-label">Stopped before you answered</span>')
		expect(html).not.toContain('decision-card')
		expect(html).not.toContain('decision-choice')
	})
})
