import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
	describeValidationIssues,
	plainValidationNote,
	renderIssuePath,
} from './validation-issues.js'

function render(schema: z.ZodType, input: unknown): string {
	const parsed = schema.safeParse(input)
	if (parsed.success) throw new Error('expected a failure')
	return describeValidationIssues(parsed.error.issues)
}

describe('validation issues as plain sentences', () => {
	it('renders list positions the way a call writes them', () => {
		expect(renderIssuePath(['edits', 0, 'old_string'])).toBe('edits[0].old_string')
		expect(renderIssuePath([])).toBe('')
	})

	it('an empty string names the field and the fix', () => {
		expect(render(z.object({ a: z.string().min(1) }), { a: '' })).toBe(
			'"a" must not be empty; send the text itself',
		)
	})

	it('a short list says how many entries it needs, and that it may be left out', () => {
		expect(render(z.object({ a: z.array(z.string()).min(2) }), { a: ['x'] })).toBe(
			'"a" is a list with too few entries; it needs at least 2 entries, or leave the field out',
		)
		expect(render(z.object({ a: z.array(z.string()).min(1) }), { a: [] })).toContain(
			'at least 1 entry',
		)
	})

	it('a missing field and a wrong type', () => {
		const schema = z.object({ a: z.string(), n: z.number().optional() })
		expect(render(schema, {})).toBe('"a" is missing; send it as a string')
		expect(render(schema, { a: 'x', n: 'five' })).toBe('"n" must be a number, not a string')
	})

	it('an unknown field is named and the fix is to remove it', () => {
		expect(render(z.object({ a: z.string() }).strict(), { a: 'x', extra: 1 })).toBe(
			'a field this tool does not take: "extra". Remove it',
		)
	})

	it('a top-level refinement with no path keeps its message, minus the trailing period', () => {
		const schema = z.object({ a: z.string() }).refine(() => false, 'Send a, not both.')
		expect(render(schema, { a: 'x' })).toBe('Send a, not both')
	})

	it('anything else keeps its own message', () => {
		expect(render(z.object({ a: z.string().regex(/^x$/, 'must be x.') }), { a: 'y' })).toBe(
			'a: must be x',
		)
	})
})

describe('wrong shape and too many entries', () => {
	const schema = z.object({ paths: z.array(z.string()).max(2), note: z.string().max(3) })
	it('says what shape a list field expects, with an example', () => {
		const text = render(schema, { paths: 'a, b', note: 'x' })
		expect(text).toContain('"paths" must be an array (a JSON list such as ["a", "b"]')
		expect(text).toContain('not a string')
	})
	it('says too many entries, not too large', () => {
		expect(render(schema, { paths: ['a', 'b', 'c'], note: 'x' })).toBe(
			'"paths" is a list with too many entries; send at most 2 entries',
		)
		expect(render(schema, { paths: [], note: 'long!' })).toBe(
			'"note" is too long; send at most 3 characters',
		)
	})
})

describe('the plain note for a person', () => {
	it('names the field the tool does not know', () => {
		expect(
			plainValidationNote([
				{ path: [], message: 'x', code: 'unrecognized_keys', keys: ['action'] },
			]),
		).toBe("The request named a field the tool doesn't know: action")
	})

	it('names a missing required field', () => {
		expect(
			plainValidationNote([
				{
					path: ['type'],
					message: 'Invalid input: expected string, received undefined',
					code: 'invalid_type',
					expected: 'string',
				},
			]),
		).toBe('The request left out a required field: type')
	})

	it('says nothing for an issue a person cannot act on', () => {
		expect(
			plainValidationNote([{ path: ['n'], message: 'too big', code: 'too_big' }]),
		).toBeUndefined()
	})
})
