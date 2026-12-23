/**
 * Deleting one conversation for good, with the same refusals wherever a person
 * asks for it.
 */

import type { SessionId } from '@namzu/sdk'

import { namzuHomePath } from '../state/home.js'
import { scheduleBoundSessions } from './cleanup.js'
import { type CliSessions, deleteIdleConversation, readConversationFacts } from './store.js'

export async function deleteConversationForGood(
	s: CliSessions,
	id: SessionId,
	options: {
		/** Throws, in words for the person, while the conversation has background work. */
		readonly assertJobsIdle: (id: SessionId) => void
		/** Runs around the removal itself, once everything else has allowed it. */
		readonly guard?: (remove: () => Promise<void>) => Promise<void>
	},
): Promise<void> {
	const facts = await readConversationFacts(s, id)
	if (facts?.started.projectId !== s.projectId)
		throw new Error('This conversation does not belong to this project.')
	if (facts.started.parent) throw new Error('Only a conversation of its own can be deleted.')
	if (facts.activeTurn)
		throw new Error('This conversation is still working. Stop it first, then delete it.')
	// A scheduled task that returns its results here would be left with nowhere to put them.
	if (scheduleBoundSessions(namzuHomePath()).has(id))
		throw new Error(
			'A scheduled task returns its results to this conversation. Change or remove the task first.',
		)
	const remove = () => deleteIdleConversation(s, id, options.assertJobsIdle)
	await (options.guard ? options.guard(remove) : remove())
}
