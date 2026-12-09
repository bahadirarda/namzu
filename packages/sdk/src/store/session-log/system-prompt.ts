import { createHash } from 'node:crypto'

import type { SessionRecord } from '../../types/session/records.js'
import type { SessionLog } from './core.js'
import { type IncrementalFold, foldSessionLog } from './incremental.js'

/**
 * A turn's system prompt, stored once per distinct text.
 *
 * Every turn used to repeat the whole prompt in its `turn_started` record, a
 * fifth of a long log. Now the first `turn_started` that has a prompt keeps the
 * text, and a later turn whose prompt is byte-identical leaves `systemPrompt`
 * out and follows its `turn_started` with a `turn_system_prompt_referenced`
 * record naming the text by SHA-256. A log written before this holds the text in
 * every `turn_started` and no reference; it reads exactly as it did.
 */

/** The lowercase hex SHA-256 of a prompt's UTF-8 bytes. */
export function systemPromptDigest(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * The prompt of `turnId` from records in log order: its own `turn_started`
 * text, or the earlier text its reference names. `undefined` when the turn
 * recorded no prompt, or names one that no record holds.
 */
export function resolveTurnSystemPrompt(
	records: Iterable<SessionRecord>,
	turnId: string,
): string | undefined {
	const texts = new Set<string>()
	let own: string | undefined
	let referenced: string | undefined
	for (const record of records) {
		if (record.type === 'turn_started') {
			if (record.systemPrompt === undefined) continue
			if (record.turnId === turnId) own = record.systemPrompt
			else texts.add(record.systemPrompt)
		} else if (record.type === 'turn_system_prompt_referenced' && record.turnId === turnId) {
			referenced = record.sha256
		}
	}
	if (own !== undefined) return own
	if (referenced === undefined) return undefined
	for (const text of texts) if (systemPromptDigest(text) === referenced) return text
	return undefined
}

/** Digests of every prompt the log already holds the text of, advanced rather than re-read. */
const promptsHeld: IncrementalFold<Set<string>, Set<string>> = {
	name: 'system-prompts-held',
	mode: 'tolerant',
	create: () => new Set<string>(),
	apply: (held, { record }) => {
		if (record.type === 'turn_started' && record.systemPrompt !== undefined) {
			held.add(systemPromptDigest(record.systemPrompt))
		}
	},
	result: (held) => new Set(held),
}

/** Whether `text` is already the stored prompt of an earlier `turn_started` in `log`. */
export async function logHoldsSystemPrompt(log: SessionLog, text: string): Promise<boolean> {
	return (await foldSessionLog(log, promptsHeld)).has(systemPromptDigest(text))
}
