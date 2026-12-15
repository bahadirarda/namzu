import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { resolveNamzuHome } from '../state/home.js'

/**
 * The answer to the fast-model suggestion, kept in its own small file beside the decision-model
 * offer's (`computer-use-decision-offer.json`), so the two never silence each other. "Not now"
 * asks again no sooner than a day later; "Don't ask again" never asks again.
 */

export type FastModelAnswer = 'later' | 'never'

export interface FastModelRecord {
	readonly answer: FastModelAnswer
	readonly at: string
}

export interface FastModelRecordOptions {
	/** The OS home (testing); the namzu home is resolved under it. */
	readonly home?: string
	readonly env?: NodeJS.ProcessEnv
}

const DAY_MS = 24 * 60 * 60 * 1000

export function fastModelOfferPath(opts: FastModelRecordOptions = {}): string {
	return join(
		resolveNamzuHome({
			...(opts.home ? { home: opts.home } : {}),
			env: opts.env ?? process.env,
		}),
		'computer-use-fast-model-offer.json',
	)
}

export function readFastModelOffer(opts: FastModelRecordOptions = {}): FastModelRecord | undefined {
	try {
		const parsed = JSON.parse(readFileSync(fastModelOfferPath(opts), 'utf8')) as Record<
			string,
			unknown
		>
		if ((parsed.answer === 'later' || parsed.answer === 'never') && typeof parsed.at === 'string')
			return { answer: parsed.answer, at: parsed.at }
	} catch {
		// An unreadable record reads as never asked: one more question, never a skipped one.
	}
	return undefined
}

export function recordFastModelOffer(
	answer: FastModelAnswer,
	opts: FastModelRecordOptions = {},
	now: () => Date = () => new Date(),
): void {
	const path = fastModelOfferPath(opts)
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	const temp = `${path}.${randomUUID()}.tmp`
	try {
		writeFileSync(temp, `${JSON.stringify({ answer, at: now().toISOString() })}\n`, {
			mode: 0o600,
		})
		renameResilientSync(temp, path, { cleanup: true })
	} catch (error) {
		rmSync(temp, { force: true })
		throw error
	}
}

/**
 * Whether the suggestion may be made now: never after "Don't ask again", never once the person
 * set `computerUse.model` to something other than `same`, and at most once a day after "Not now".
 */
export function shouldSuggestFastModel(input: {
	readonly record: FastModelRecord | undefined
	/** `computerUse.model` as saved; a model or `auto` is the person's own choice, `same` is the default. */
	readonly modelSetting: string | undefined
	readonly now: number
}): boolean {
	const word = input.modelSetting?.trim()
	if (word !== undefined && word !== '' && word !== 'same') return false
	if (!input.record) return true
	if (input.record.answer === 'never') return false
	const at = Date.parse(input.record.at)
	return Number.isNaN(at) || input.now - at >= DAY_MS
}
