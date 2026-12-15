import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	readComputerUseOffer,
	readOffer,
	recordComputerUseOffer,
	recordOffer,
} from '../../integrations/decision/connection.js'
import {
	type DecisionRecordTarget,
	answerDecisionFlow,
	runIsForeground,
} from '../computer-use-decision-offer.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-cu-offer-unit-'))
})
afterEach(() => removeTempDir(home))

it('a run belongs to the conversation on screen only when the ids are the same', () => {
	expect(runIsForeground('a', 'a')).toBe(true)
	expect(runIsForeground('pal', 'a')).toBe(false)
	expect(runIsForeground('a', undefined)).toBe(false)
})

it('an answer goes to the record of the flow that asked, and the flow ends with it', () => {
	const opts = { home, env: {} }
	const records = {
		'computer-use': (answer: 'later' | 'never') => recordComputerUseOffer(answer, opts),
		pick: (answer: 'later' | 'never') => recordOffer(answer, opts),
	}
	const target: { current: DecisionRecordTarget } = { current: 'computer-use' }
	answerDecisionFlow(target, 'later', records)
	expect(readComputerUseOffer(opts)?.answer).toBe('later')
	expect(readOffer(opts)).toBeUndefined()
	// A later flow that never named its record answers to the model pick's, not the finished flow's.
	answerDecisionFlow(target, 'never', records)
	expect(readOffer(opts)?.answer).toBe('never')
	expect(readComputerUseOffer(opts)?.answer).toBe('later')
	expect(existsSync(join(home, '.namzu'))).toBe(true)
	expect(readFileSync(join(home, '.namzu', 'decision-offer.json'), 'utf8')).toContain('never')
})

it('going back a step keeps the flow, and so its record', () => {
	const opts = { home, env: {} }
	const records = {
		'computer-use': (answer: 'later' | 'never') => recordComputerUseOffer(answer, opts),
		pick: (answer: 'later' | 'never') => recordOffer(answer, opts),
	}
	const target: { current: DecisionRecordTarget } = { current: 'computer-use' }
	answerDecisionFlow(target, 'later', records, false)
	expect(target.current).toBe('computer-use')
})
