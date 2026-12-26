/**
 * Whether Namzu's Python can be used, told to the model while it cannot: on its way, failed, or not
 * available. Said when the state changes, and once more when it is ready. A step or a percent of the
 * install is not told: it would be stale in the conversation.
 */

import type { Message } from '@namzu/sdk'

import type { PythonNote } from '../runtime/python-download.js'
import { PYTHON_FAILURE_WORDS } from '../runtime/python-install-state.js'
import { frameReminder, reminderKindOf } from './frame.js'

const STATE = /^<python state="([a-z-]+)">$/m

const WITHOUT_IT =
	"`python` in a shell command is not Namzu's here and may not be there. For a document that needs it, write a Markdown, HTML or CSV file instead, or tell the person"

function words(note: PythonNote): string {
	switch (note.state) {
		case 'ready':
			return "Namzu's Python is ready now: it is on PATH as `python`, with its libraries. This replaces what you were told about it before."
		case 'coming':
			return `Namzu's Python is not ready yet: it is being set up. ${WITHOUT_IT} it is on its way and ask them to try again shortly.`
		case 'failed':
			return `Namzu's Python is not ready, because ${PYTHON_FAILURE_WORDS[note.reason]}. ${WITHOUT_IT} why.`
		case 'unavailable':
			return `Namzu's Python is not available on this computer. ${WITHOUT_IT} so.`
	}
}

/** The reminder to append before the next request; empty when the state is already known. */
export function pythonRuntimeReminders(input: {
	readonly messages: readonly Message[]
	readonly note: PythonNote
}): string[] {
	const { note } = input
	const state = note.state === 'failed' ? `failed-${note.reason}` : note.state
	let told: string | undefined
	for (let i = input.messages.length - 1; i >= 0 && told === undefined; i--) {
		const message = input.messages[i] as Message
		if (reminderKindOf(message) !== 'python-runtime' || typeof message.content !== 'string')
			continue
		told = STATE.exec(message.content)?.[1]
	}
	// A conversation that never heard it was missing has nothing to hear.
	if (told === state || (state === 'ready' && told === undefined)) return []
	return [frameReminder('python-runtime', `<python state="${state}">\n${words(note)}\n</python>`)]
}
