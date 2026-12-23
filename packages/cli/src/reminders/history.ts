import { type Message, historyContentShed } from '@namzu/sdk'

import { frameReminder, reminderKindOf } from './frame.js'

export interface HistoryRulesInput {
	readonly messages: readonly Message[]
	/** The rules of the history tools, as this session holds them. */
	readonly rules: string
}

/**
 * How to use the history tools, said once something has left the context (a
 * summary, a cleared or cut result, a shortened reply). Until then everything is
 * still in view and the rules would only send the model looking for it. Said
 * again when a later compaction takes the note itself out.
 */
export function historyRulesReminders(input: HistoryRulesInput): string[] {
	if (!historyContentShed(input.messages)) return []
	if (input.messages.some((message) => reminderKindOf(message) === 'history-rules')) return []
	return [frameReminder('history-rules', input.rules)]
}
