import type {
	DecisionLocalModelView,
	DecisionModelView,
} from '../shared/decision-model-protocol.js'
import { getConfirmation, localModelAction } from './decision-model-model.js'

/**
 * The words and rules of the offer made at the first computer-use step when no decision model is
 * connected: a small helper model on this computer can choose where to click without a round trip
 * to the internet. Pure data and functions, so the card and its rules are tested as data.
 */

export const OFFER_TITLE = 'Computer use can be quicker'

export const OFFER_TEXT =
	'A small helper model on this computer can choose where to click without a round trip to the internet. Check this computer?'

export const OFFER_KEEPS_WORKING =
	'Computer use keeps working as it does now while you decide and while anything downloads.'

/** The honest limit of a small local model, said where a model is offered. */
export const OFFER_LIMIT =
	'A small model on this computer makes the click choice faster; it is unsure on more yes/no points than one through an API, which stays more decisive.'

export type OfferPlan =
	| { kind: 'connected'; text: string }
	| { kind: 'api'; text: string; machine: string }
	| { kind: 'use'; machine: string; model: DecisionLocalModelView; url: string; name: string }
	| { kind: 'get'; machine: string; model: DecisionLocalModelView; url: string; question: string }
	| { kind: 'server'; machine: string; model: DecisionLocalModelView; text: string }

/**
 * What the machine check leads to: use a model that is already here, ask before downloading one
 * through the running server, say how to get a server when none runs, or point at an API when this
 * computer is too small. A download is never started from here.
 */
export function planOffer(view: DecisionModelView): OfferPlan {
	if (view.place !== 'off')
		return { kind: 'connected', text: 'A decision model is already connected.' }
	const local = view.local
	if (!local)
		return {
			kind: 'api',
			machine: '',
			text: 'This version of Namzu cannot run a model on this computer. Connect one through an API in Settings, Decision model.',
		}
	const machine = local.machine ?? ''
	const model = local.models.find((item) => item.recommended)
	if (local.noLocal || !model)
		return {
			kind: 'api',
			machine,
			text: `${local.headline} Connect one through an API in Settings, Decision model.`.trim(),
		}
	const action = localModelAction(model)
	if (action.kind === 'use')
		return { kind: 'use', machine, model, url: action.url, name: action.name }
	if (action.kind === 'get')
		return { kind: 'get', machine, model, url: action.url, question: getConfirmation(model) }
	const how =
		action.kind === 'command'
			? `To get ${model.label}, run: ${action.command}`
			: 'To run a model here, install Ollama (ollama.com) and start it; Namzu finds it the next time it asks.'
	return {
		kind: 'server',
		machine,
		model,
		text: `No model server is running on this computer. ${how} Or connect one through an API in Settings, Decision model.`,
	}
}

/** The line after a test: what was connected and how fast it answers, or why not. */
export function resultLine(
	label: string,
	test: { ok: boolean; uncalibrated: boolean; text: string },
): {
	ok: boolean
	text: string
} {
	if (test.ok && !test.uncalibrated) {
		const ms = /(\d+)\s*ms/.exec(test.text)?.[1]
		return {
			ok: true,
			text: `Decision model ready: ${label} on this computer${ms ? `, answers in about ${ms} ms` : ''}. Computer use will use it from the next step.`,
		}
	}
	if (test.ok)
		return {
			ok: true,
			text: `${label} is connected, but this server returns no probabilities, so decisions stay with the rules. Computer use works as before.`,
		}
	return {
		ok: false,
		text: `${label} was saved but did not answer: ${test.text.replace(/^Not connected:\s*/, '')} Computer use works as before. You can check it in Settings, Decision model.`,
	}
}

/**
 * Whether computer use has started in this conversation: the host reported its backend, or a step,
 * a picture of the screen or an app it used. The offer comes after the reply that follows.
 */
export function computerUsedIn(thread: {
	computerBackend?: unknown
	computerSteps?: readonly unknown[]
	computerFrames?: readonly unknown[]
	computerApps?: unknown
}): boolean {
	return (
		thread.computerBackend !== undefined ||
		(thread.computerSteps?.length ?? 0) > 0 ||
		(thread.computerFrames?.length ?? 0) > 0 ||
		thread.computerApps !== undefined
	)
}
