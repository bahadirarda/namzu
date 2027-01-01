/**
 * The rules the model is given, held against the code they speak of: what full access still asks,
 * and the file-tool rule cut to the tools its reader holds.
 */

import { CODING_AGENT_DEDICATED_TOOLS_RULE, createReviewHandler } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { EXPLORE_PROMPT, PLAN_PROMPT } from '../../integrations/subagents/runtime.js'
import { permissionModeDescription } from '../../permissions/mode.js'
import { permissionSentence } from '../environment.js'
import { composeSessionSystemPrompt, sessionPromptInput } from '../system-prompt.js'

/** Whether full access puts this call to the person. */
async function asked(call: Record<string, unknown>): Promise<boolean> {
	let prompted = false
	const handler = createReviewHandler({
		mode: 'bypass',
		prompt: async () => {
			prompted = true
			return { kind: 'approve' }
		},
	})
	await handler({
		type: 'tool_review',
		sessionId: 's',
		turnId: 't',
		checkpointId: 'c',
		toolCalls: [
			{
				id: 'c1',
				name: 'bash',
				input: { command: 'x' },
				isDestructive: false,
				authorization: { decision: 'review' },
				...call,
			},
		],
	} as never)
	return prompted
}

describe('what full access is said to ask', () => {
	const texts = {
		'to the model': permissionSentence({ escape: 'ask', interactive: true, mode: 'bypass' }),
		'to the person': permissionModeDescription('bypass'),
	}

	it('matches what the review asks', async () => {
		expect(await asked({ escalation: { sandboxEscape: true } })).toBe(false)
		expect(await asked({ escalation: { protectedPaths: ['/p'] } })).toBe(false)
		expect(await asked({ escalation: { dangerousRemoval: 'rm -rf ~' } })).toBe(true)
		// A tool's own step that sends, deletes or pays is marked as always needing a yes.
		expect(await asked({ requiresApproval: true })).toBe(true)
	})

	it.each(Object.entries(texts))('is true as said %s', (_to, text) => {
		expect(text).toContain('removing a home or top-level directory')
		expect(text).toContain('sends, deletes or pays')
		// Neither is asked in this mode, so neither is named among what is.
		const stillAsked = text.slice(text.search(/still does|except/))
		expect(stillAsked).not.toMatch(/sandbox/i)
		expect(text).not.toMatch(/protected files/i)
	})
})

/** The comparisons of the dedicated-tools rule in a prompt, by the tool each one opens with. */
function comparisons(text: string): string[] {
	const line = text.split('\n').find((one) => one.startsWith('- Prefer dedicated tools'))
	return [...(line?.matchAll(/`(\w+)` over /g) ?? [])].map((match) => match[1] ?? '')
}

describe('the dedicated-tools rule', () => {
	const all = comparisons(CODING_AGENT_DEDICATED_TOOLS_RULE)
	const session = (withheldTools: readonly string[]) =>
		composeSessionSystemPrompt(sessionPromptInput({ withheldTools, anyToolDeferred: false }, {})) ??
		''

	it('compares every file tool when all are held', () => {
		expect(all).toEqual(['read', 'grep', 'glob', 'edit', 'write'])
		expect(comparisons(session([]))).toEqual(all)
	})

	it.each(['read', 'grep', 'glob', 'edit', 'write'])(
		'loses only the comparison about %s when that is withheld',
		(withheld) => {
			const prompt = session([withheld])
			expect(comparisons(prompt)).toEqual(all.filter((name) => name !== withheld))
			expect(prompt).toContain('- Search the project, not `/`')
		},
	)

	it('is left out without a shell to compare with', () => {
		expect(comparisons(session(['bash']))).toEqual([])
		expect(session(['bash'])).toContain('- Search the project, not `/`')
	})

	it.each([
		['explore', EXPLORE_PROMPT],
		['plan', PLAN_PROMPT],
	])('reaches %s without the tools that write, and without the change heading', (_name, text) => {
		expect(comparisons(text)).toEqual(['read', 'grep', 'glob'])
		expect(text).toContain('- Search the project, not `/`')
		expect(text).not.toContain('only when you were asked to change')
	})
})
