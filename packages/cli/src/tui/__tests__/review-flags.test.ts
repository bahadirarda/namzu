import { describe, expect, it } from 'vitest'

import { readReviewArgs, typedReviewFlags } from '../review-args.js'

/**
 * `/review low --fix --comment words`: what turns something on, and only when the person typed it.
 */

const read = (line: string) => readReviewArgs(line.split(' ').filter(Boolean))

describe('what stands before and after the instructions of /review', () => {
	it('reads a level and the flags from either end, and leaves the words', () => {
		expect(read('high --fix check the parser --comment')).toEqual({
			options: { level: 'high', fix: true, comment: true },
			instructions: 'check the parser',
		})
		expect(read('--fix max')).toEqual({ options: { level: 'max', fix: true } })
		expect(read('')).toEqual({ options: {} })
	})

	it('leaves a flag or a level inside a sentence as part of it', () => {
		expect(read('check how --fix is parsed')).toEqual({
			options: {},
			instructions: 'check how --fix is parsed',
		})
		// One level only: the second word is the person's.
		expect(read('low high water marks')).toEqual({
			options: { level: 'low' },
			instructions: 'high water marks',
		})
		expect(read('--force push handling')).toEqual({
			options: {},
			instructions: '--force push handling',
		})
	})
})

describe('a flag the person typed', () => {
	/** The stretch of `line` that holds `part`, as something that was not typed. */
	const pasted = (line: string, part: string) => [
		{ start: line.indexOf(part), end: line.indexOf(part) + part.length },
	]

	it('counts at either end of the line, and nowhere else', () => {
		expect(typedReviewFlags('/review low --fix words --comment', [])).toEqual({
			fix: true,
			comment: true,
		})
		expect(typedReviewFlags('/review the --fix and --comment flags', [])).toEqual({
			fix: false,
			comment: false,
		})
	})

	it('does not count when it was pasted, or came with a recalled line', () => {
		const line = '/review --fix look here --comment'
		expect(typedReviewFlags(line, pasted(line, 'look here --comment'))).toEqual({
			fix: true,
			comment: false,
		})
		expect(typedReviewFlags(line, [{ start: 0, end: line.length }])).toEqual({
			fix: false,
			comment: false,
		})
		// A paste over only part of the word is not the person typing it.
		expect(typedReviewFlags(line, pasted(line, 'fix'))).toMatchObject({ fix: false })
	})
})
