import { buildTodoWriteTool } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { CONVERSATION_EVIDENCE_GUIDANCE } from '../../integrations/sessions/conversation-search.js'
import { composeMemoryGuidance } from '../../memory/typed.js'
import { NAMZU_WORKING_DOCTRINE } from '../doctrine.js'
import { replyRules } from '../system-prompt.js'

/**
 * How the model is told to work with the person: keep them informed through a
 * long turn, look back before repeating an
 * investigation, and read the recorded fields it is shown.
 */

describe('keeping the person informed', () => {
	it('asks for one line before the first call and another only when there is something to tell', () => {
		const rules = replyRules()
		expect(rules).toContain(
			'Before your first tool call, say in one short sentence what you are about to do',
		)
		expect(rules).toContain(
			'put no text beside tool calls until you have a finding, a change of direction or a blocker',
		)
		// Said in the reply rules alone, so the working rules do not say it a second time.
		expect(NAMZU_WORKING_DOCTRINE).not.toContain('before the first call')
	})

	it('makes a task list optional, for work of three or more distinct steps', () => {
		// Said by the list's own tool, not by the system prompt.
		const { description } = buildTodoWriteTool({} as never, {} as never)
		expect(description).toContain('three or more distinct steps')
		expect(description).toContain('done in two steps')
	})
})

describe('looking back before investigating again', () => {
	it('has the model look at what it can see before it searches, when an error comes back', () => {
		expect(CONVERSATION_EVIDENCE_GUIDANCE).toContain(
			'Before you investigate an error again, look at the earlier turns you can see; only when its output is no longer visible, search this conversation for a short phrase from it',
		)
	})

	it('opens with the one rule about history, and says what to do after an empty search', () => {
		expect(CONVERSATION_EVIDENCE_GUIDANCE).toContain(
			'## Conversation evidence\nIf the answer is in your own earlier messages or tool results that are visible now, answer from them; do not search. Use the history tools only for something no longer visible (after compaction or a restart).',
		)
		expect(CONVERSATION_EVIDENCE_GUIDANCE).toContain(
			'After one empty or incomplete history search, answer from what is in context and say what is unverified',
		)
		expect(CONVERSATION_EVIDENCE_GUIDANCE).not.toContain(
			'This works before compaction as well as after',
		)
	})
})

describe('recorded fields are explained in plain words', () => {
	it('names every field a recalled-evidence quote carries', () => {
		for (const key of [
			'visibleEvidence',
			'textQuote',
			'recordKind',
			'toolName',
			'isError',
			'omittedVisibleEvidence',
			'excerptGuidance',
			'recordKindGuidance',
			'visibleEvidenceGuidance',
		]) {
			expect(CONVERSATION_EVIDENCE_GUIDANCE, key).toContain(`\`${key}\``)
		}
	})

	it('names the fields of a recalled memory line', () => {
		const guidance = composeMemoryGuidance({ taskList: true })
		expect(guidance).toContain('`updatedAt`')
		expect(guidance).toContain('`sourceTurn`')
	})
})
