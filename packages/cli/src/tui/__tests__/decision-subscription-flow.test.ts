import { describe, expect, it } from 'vitest'

import { DECISION_WHERE_OPTIONS, DECISION_WHERE_VALUES } from '../decision-local-flow.js'
import {
	SUBSCRIPTION_OFFER_OPTIONS,
	SUBSCRIPTION_OFFER_VALUES,
	createPrivacyLineGate,
	decisionWhereChoices,
	subscriptionFromValue,
	subscriptionOfferWording,
	subscriptionValue,
} from '../decision-subscription-flow.js'

describe('the place choice', () => {
	it('shows "Through your ChatGPT plan" only when signed in, first in the list', () => {
		const out = decisionWhereChoices([])
		expect(out.values).toEqual([...DECISION_WHERE_VALUES])
		expect(out.options.map((o) => o.label)).not.toContain('Through your ChatGPT plan')
		const signedIn = decisionWhereChoices(['codex'])
		expect(signedIn.options[0]?.label).toBe('Through your ChatGPT plan')
		expect(signedIn.values[0]).toBe(subscriptionValue('codex'))
		expect(signedIn.options.slice(1)).toEqual([...DECISION_WHERE_OPTIONS])
		expect(signedIn.values).toHaveLength(signedIn.options.length)
		expect(signedIn.options[0]?.description).toContain(
			'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
		)
	})
	it('reads the value back', () => {
		expect(subscriptionFromValue('subscription:codex')).toBe('codex')
		expect(subscriptionFromValue('api')).toBeUndefined()
	})
})

describe('the offer', () => {
	it('asks in these words and keeps the local path for people who want it', () => {
		expect(subscriptionOfferWording('codex')).toEqual({
			title: 'Use your ChatGPT plan for quick decisions?',
			notice: 'Small calls, no extra key, no download.',
			privacy:
				'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
		})
		expect(SUBSCRIPTION_OFFER_VALUES).toEqual(['yes', 'computer', 'later', 'never'])
		expect(SUBSCRIPTION_OFFER_OPTIONS.map((o) => o.label)).toEqual([
			'Yes',
			'On this computer instead',
			'Not now',
			"Don't ask again",
		])
	})
	it('does not check this computer before the person asks for it', () => {
		const text = JSON.stringify(SUBSCRIPTION_OFFER_OPTIONS[0])
		expect(text).not.toMatch(/graphics|memory|disk/i)
	})
})

describe('the privacy line gate', () => {
	it('is skipped once after a yes on the offer, then said again', () => {
		const gate = createPrivacyLineGate()
		gate.said()
		expect(gate.needed()).toBe(false)
		expect(gate.needed()).toBe(true)
	})
	it('says the line on a manual connect after a declined or closed offer', () => {
		const gate = createPrivacyLineGate()
		// The offer was shown and declined: nothing is marked.
		expect(gate.needed()).toBe(true)
	})
})
