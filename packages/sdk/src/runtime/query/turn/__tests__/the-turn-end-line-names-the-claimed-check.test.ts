import { describe, expect, it } from 'vitest'

import type { TurnOutcome, TurnOutcomeCheck } from '../../../../types/session/outcome.js'
import { compareAnswerToOutcome } from '../answer-claims.js'

const check = (
	command: string,
	result: TurnOutcomeCheck['result'],
	step: number,
): TurnOutcomeCheck => ({ command, step, result, ...(result === 'failed' ? { exitCode: 1 } : {}) })

const record = (checks: readonly TurnOutcomeCheck[]): TurnOutcome => ({
	verdict: 'failing',
	basis: 'calls',
	changes: { total: 1, paths: ['src/a.ts'], outsideKnownTools: false },
	checks,
})

describe('the turn-end line only contradicts a claim about the kind of check that failed', () => {
	it('stays quiet about "the tests pass" when the failed call is a lint run', () => {
		const outcome = record([check('pnpm test', 'passed', 1), check('pnpm lint', 'failed', 2)])
		expect(compareAnswerToOutcome('The tests pass.', outcome)).toBeUndefined()
	})

	it('speaks when the failed call is the test run', () => {
		const outcome = record([check('pnpm test', 'failed', 1)])
		expect(compareAnswerToOutcome('The tests pass.', outcome)?.record).toBe('check-failed')
	})

	it('speaks about a plain "all checks pass" for any failed check', () => {
		const outcome = record([check('pnpm lint', 'failed', 1)])
		expect(compareAnswerToOutcome('All checks pass.', outcome)?.claim).toBe('checks')
	})

	it('stays quiet when a later run of the same kind passed', () => {
		const outcome = record([check('pnpm test', 'failed', 1), check('pnpm test', 'passed', 2)])
		expect(compareAnswerToOutcome('The tests pass.', outcome)).toBeUndefined()
	})

	it('still speaks when the later pass ran only one file and the failed run was the whole suite', () => {
		const outcome = record([
			check('pnpm test', 'failed', 1),
			check('pnpm vitest run src/a.test.ts', 'passed', 2),
		])
		expect(compareAnswerToOutcome('The tests pass.', outcome)?.record).toBe('check-failed')
	})

	it('stays quiet when a full run passed after a failed single-file run', () => {
		const outcome = record([
			check('pnpm vitest run src/a.test.ts', 'failed', 1),
			check('pnpm test', 'passed', 2),
		])
		expect(compareAnswerToOutcome('The tests pass.', outcome)).toBeUndefined()
	})
})
