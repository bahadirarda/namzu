import type { Message } from '@namzu/sdk'

import {
	additionalDirectoriesFact,
	computerUseFailureFact,
	replyLanguageFact,
} from '../context/environment.js'
import { replyStyleNote } from '../context/system-prompt.js'
import { snapshotReminders } from './snapshot.js'

/**
 * What the person set up for the session and may change while it runs: the
 * folders added to it, the reply language and style, and why computer use
 * could not start. Said as notes rather than in the system prompt, so a change
 * costs one note and leaves everything before it as it was.
 */
export interface SessionSettingsFacts {
	/** The folders added to the session that this reply reaches now. */
	readonly directories: readonly string[]
	/** False where the session holds no file tools: the folders are reached by commands. */
	readonly filesOffered: boolean
	readonly language?: string | undefined
	/** The person's reply style, as they wrote it. */
	readonly outputStyle?: string | undefined
	/** Why computer use is switched on and could not start. */
	readonly computerUseFailure?: string | undefined
	readonly desktop?: boolean
}

export interface SessionSettingsInput {
	readonly messages: readonly Message[]
	readonly facts: SessionSettingsFacts
}

const FIRST = 'How the person has set up this session. Go by it; it needs no announcement.'

const CHANGED =
	'The person changed how this session is set up. Each part below replaces what you were told before; this needs no announcement.'

/** The reminders to append before the next request; empty when nothing changed. */
export function sessionSettingsReminders(input: SessionSettingsInput): string[] {
	const { facts } = input
	return snapshotReminders({
		messages: input.messages,
		kind: 'session-settings',
		tag: 'setting',
		first: FIRST,
		changed: CHANGED,
		sections: [
			{
				key: 'folders',
				text:
					facts.directories.length > 0
						? additionalDirectoriesFact(facts.directories, facts.filesOffered)
						: null,
				gone: 'No folders are added to this session now. One named earlier counts as outside the working directory again.',
			},
			{
				key: 'language',
				text: facts.language ? replyLanguageFact(facts.language) : null,
				gone: "The preferred reply language was cleared: reply in the language of the person's latest message.",
			},
			{
				key: 'style',
				text: replyStyleNote(facts.outputStyle) ?? null,
				gone: 'The reply style the person had asked for was cleared: write replies as the other rules say.',
			},
			{
				key: 'computer-use',
				text: facts.computerUseFailure
					? computerUseFailureFact(facts.computerUseFailure, facts.desktop === true)
					: null,
				gone: 'The computer use start failure noted earlier no longer applies.',
			},
		],
	})
}
