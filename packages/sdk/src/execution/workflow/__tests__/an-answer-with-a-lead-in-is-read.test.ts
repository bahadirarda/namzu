import { describe, expect, it } from 'vitest'

import { parseJsonText } from '../schema.js'
import { META, makeHost, runScript } from './host.js'

const FINDINGS = { findings: [{ title: 'a', body: 'has "quotes" and {braces}' }] }

describe('a structured answer after a long run', () => {
	it('is read whole, or from one fence, as before', () => {
		expect(parseJsonText(JSON.stringify(FINDINGS))).toEqual({ ok: true, value: FINDINGS })
		expect(parseJsonText(`\`\`\`json\n${JSON.stringify(FINDINGS)}\n\`\`\``)).toEqual({
			ok: true,
			value: FINDINGS,
		})
	})

	it('is read after a sentence that leads into a fence', () => {
		const text = `Here are my findings.\n\n\`\`\`json\n${JSON.stringify(FINDINGS)}\n\`\`\`\n\nLet me know.`
		expect(parseJsonText(text)).toEqual({ ok: true, value: FINDINGS })
	})

	it('is read after a sentence that leads into a bare object', () => {
		expect(parseJsonText(`Done reviewing. ${JSON.stringify(FINDINGS)}`)).toEqual({
			ok: true,
			value: FINDINGS,
		})
	})

	it('takes the last block when the text holds several', () => {
		const text = 'Draft: {"a":1}\n\nFinal:\n```json\n{"a":2}\n```'
		expect(parseJsonText(text)).toEqual({ ok: true, value: { a: 2 } })
	})

	it('prefers the candidate the schema accepts over a later example or citation', () => {
		const accepts = (v: unknown) =>
			typeof v === 'object' && v !== null && !Array.isArray(v) && 'findings' in v
		const trailing = `${JSON.stringify(FINDINGS)}\n\nSee [1] for context; use [] when none.`
		expect(parseJsonText(trailing, accepts)).toEqual({ ok: true, value: FINDINGS })
		const fenced = `\`\`\`json\n${JSON.stringify(FINDINGS)}\n\`\`\`\nFor example:\n\`\`\`json\n{"note":1}\n\`\`\``
		expect(parseJsonText(fenced, accepts)).toEqual({ ok: true, value: FINDINGS })
	})

	it('falls back to the last candidate when none is accepted, so the schema error stays specific', () => {
		expect(parseJsonText('x {"a":1} y {"b":2}', () => false)).toEqual({
			ok: true,
			value: { b: 2 },
		})
	})

	it('reads the answer after a stray opening brace in the lead-in', () => {
		expect(parseJsonText('I open with { as a symbol. {"a":1}')).toEqual({
			ok: true,
			value: { a: 1 },
		})
	})

	it('still refuses text with no JSON in it', () => {
		expect(parseJsonText('I could not finish.')).toEqual({ ok: false })
	})
})

describe('a run whose agents all failed', () => {
	it('is a failed run, not an empty result that reads as all clear', async () => {
		const { result } = await runScript(
			`${META}const r = await parallel([1, 2].map((i) => () => agent('review ' + i, { schema: { type: 'object' } }))); return { confirmed: r.filter(Boolean) }`,
			{
				host: {
					...makeHost(),
					spawnAgent: async () => ({
						state: 'done',
						text: 'not json at all',
						tokens: 5,
						toolCalls: 2,
					}),
				},
			},
		)
		expect(result.status).toBe('failed')
		expect(result.error).toContain('Every agent in this run failed (2 of 2)')
		expect(result.error).toContain('not valid JSON')
		// The script's own return value stays on the record beside the error.
		expect(result.result).toEqual({ confirmed: [] })
	})

	it('stays completed when one agent of two answered', async () => {
		let n = 0
		const { result } = await runScript(
			`${META}const r = await parallel([1, 2].map((i) => () => agent('review ' + i))); return r`,
			{
				host: {
					...makeHost(),
					spawnAgent: async () => {
						n++
						return n === 1
							? { state: 'error', tokens: 1, toolCalls: 0, error: 'boom' }
							: { state: 'done', text: 'fine', tokens: 1, toolCalls: 0 }
					},
				},
			},
		)
		expect(result.status).toBe('completed')
	})
})
