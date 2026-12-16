import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { DecisionModelView } from '../shared/decision-model-protocol.js'
import { TYPED_SERVICE_PRIVACY_LINE } from './decision-model-model.js'
import { ApiRows } from './decision-model-section.js'
import type { DecisionModelControls } from './use-decision-model.js'

const view: DecisionModelView = {
	place: 'api',
	points: {
		notify: 'off',
		memory: 'off',
		skill: 'off',
		pick: 'off',
	} as DecisionModelView['points'],
	switchedOff: false,
}
const control = { busy: false, view, place: 'api' } as unknown as DecisionModelControls

function html(initialDraft?: { kind: 'openai' | 'openrouter' }) {
	return renderToStaticMarkup(
		createElement(ApiRows, { view, control, ...(initialDraft ? { initialDraft } : {}) }),
	)
}

it('shows the OpenAI privacy line when OpenAI is the chosen service', () => {
	expect(html({ kind: 'openai' })).toContain(TYPED_SERVICE_PRIVACY_LINE)
})

it('does not show the OpenAI privacy line for another service', () => {
	expect(html({ kind: 'openrouter' })).not.toContain(TYPED_SERVICE_PRIVACY_LINE)
	expect(html()).not.toContain(TYPED_SERVICE_PRIVACY_LINE)
})
