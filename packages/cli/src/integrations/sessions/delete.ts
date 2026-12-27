/**
 * Deleting one conversation for good, with the same refusals wherever a person
 * asks for it.
 */

import type { SessionId } from '@namzu/sdk'

import { namzuHomePath } from '../state/home.js'
import { registeredOnScreen, scheduleBoundSessions } from './cleanup.js'
import { type CliSessions, deleteIdleConversation, readConversationFacts } from './store.js'

export async function deleteConversationForGood(
	s: CliSessions,
	id: SessionId,
	options: {
		/** Throws, in words for the person, while the conversation has background work. */
		readonly assertJobsIdle: (id: SessionId) => void
		/** Leave a conversation that is no longer archived. */
		readonly onlyArchived?: boolean
		/** Runs around the removal itself, once everything else has allowed it. */
		readonly guard?: (remove: () => Promise<void>) => Promise<void>
	},
): Promise<void> {
	const facts = await readConversationFacts(s, id)
	if (facts?.started.projectId !== s.projectId)
		throw new Error('This conversation does not belong to this project.')
	if (facts.started.parent) throw new Error('Only a conversation of its own can be deleted.')
	// A scheduled task that returns its results here would be left with nowhere to put them.
	if (scheduleBoundSessions(namzuHomePath()).has(id))
		throw new Error(
			'A scheduled task returns its results to this conversation. Change or remove the task first.',
		)
	// Asked under the writer lease, for the conversation and for each of its children.
	const assertIdle = (target: SessionId) => {
		if (registeredOnScreen(namzuHomePath(), process.pid).has(target))
			throw new Error(
				'This conversation is open in another Namzu, or has background work running there. Close it or stop the work there first.',
			)
		options.assertJobsIdle(target)
	}
	const remove = () =>
		deleteIdleConversation(s, id, assertIdle, {
			...(options.onlyArchived === true ? { onlyArchived: true } : {}),
		})
	await (options.guard ? options.guard(remove) : remove())
}
