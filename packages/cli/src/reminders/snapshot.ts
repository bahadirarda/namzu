import { createHash } from 'node:crypto'

import type { Message } from '@namzu/sdk'

import { type ReminderKind, frameReminder, reminderKindOf } from './frame.js'

/**
 * Standing facts in parts: each part is said in full the first time the
 * conversation hears it, again only when its text is no longer what was last
 * said, and in words when it is gone. The conversation is the record: the
 * digest said with each part is compared with the whole text of now, so a
 * removed line counts as a change, and a resumed or compacted conversation
 * needs no counter of its own.
 */
export interface SnapshotSection {
	/** Stable name of the part; what a later change replaces. */
	readonly key: string
	/** The text of the part, or null when there is none. */
	readonly text: string | null
	/** Said once when a part the conversation was told of is gone. */
	readonly gone: string
}

export interface SnapshotInput {
	readonly messages: readonly Message[]
	readonly kind: ReminderKind
	/** The name the parts are wrapped in. */
	readonly tag: string
	/** Said above the parts the first time, and above later changes. */
	readonly first: string
	readonly changed: string
	readonly sections: readonly SnapshotSection[]
}

function digestOf(text: string): string {
	return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** The digest last announced for each part; `none` once a part was announced as gone. */
function announced(input: SnapshotInput): Map<string, string> {
	const line = new RegExp(`^<${input.tag} key="([a-z-]+)" digest="([0-9a-f]+|none)">$`)
	const told = new Map<string, string>()
	for (const message of input.messages) {
		if (reminderKindOf(message) !== input.kind || typeof message.content !== 'string') continue
		for (const text of message.content.split('\n')) {
			const match = line.exec(text)
			if (match?.[1] !== undefined && match[2] !== undefined) told.set(match[1], match[2])
		}
	}
	return told
}

/** The reminders to append before the next request; empty when everything is already known. */
export function snapshotReminders(input: SnapshotInput): string[] {
	const told = announced(input)
	const first = told.size === 0
	const blocks: string[] = []
	const block = (key: string, digest: string, text: string) =>
		`<${input.tag} key="${key}" digest="${digest}">\n${text}\n</${input.tag}>`
	for (const section of input.sections) {
		const text = section.text?.trim() ?? ''
		const known = told.get(section.key)
		if (text.length === 0) {
			// Gone only matters to a conversation that was told it was there.
			if (known !== undefined && known !== 'none') {
				blocks.push(block(section.key, 'none', section.gone))
			}
			continue
		}
		const digest = digestOf(text)
		if (known === digest) continue
		blocks.push(block(section.key, digest, text))
	}
	if (blocks.length === 0) return []
	return [
		frameReminder(input.kind, `${first ? input.first : input.changed}\n\n${blocks.join('\n\n')}`),
	]
}
