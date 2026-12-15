import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { QuestionFn } from '../../../tui/agent.js'
import {
	fastModelOfferPath,
	readFastModelOffer,
	recordFastModelOffer,
	shouldSuggestFastModel,
} from '../fast-model-offer-record.js'
import { createFastModelOffer } from '../operator.js'

const DAY = 24 * 60 * 60 * 1000
let dir = ''
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'namzu-fast-record-'))
})
afterEach(() => removeTempDir(dir))

describe('the fast-model suggestion record', () => {
	it('lives in its own file beside the decision offer, and reads back what was written', () => {
		const opts = { env: { NAMZU_HOME: dir } as NodeJS.ProcessEnv }
		expect(fastModelOfferPath(opts)).toBe(join(dir, 'computer-use-fast-model-offer.json'))
		expect(readFastModelOffer(opts)).toBeUndefined()
		recordFastModelOffer('later', opts, () => new Date('2030-01-02T03:04:05.000Z'))
		expect(readFastModelOffer(opts)).toEqual({ answer: 'later', at: '2030-01-02T03:04:05.000Z' })
		writeFileSync(fastModelOfferPath(opts), 'not json')
		expect(readFastModelOffer(opts)).toBeUndefined()
	})

	it('Not now waits a day (fake clock), Dont ask again never asks, an explicit model never asks', () => {
		const at = '2030-01-01T00:00:00.000Z'
		const t0 = Date.parse(at)
		const base = { modelSetting: undefined, now: t0 }
		expect(shouldSuggestFastModel({ ...base, record: undefined })).toBe(true)
		expect(shouldSuggestFastModel({ ...base, record: { answer: 'later', at } })).toBe(false)
		expect(
			shouldSuggestFastModel({ ...base, now: t0 + DAY - 1, record: { answer: 'later', at } }),
		).toBe(false)
		expect(
			shouldSuggestFastModel({ ...base, now: t0 + DAY, record: { answer: 'later', at } }),
		).toBe(true)
		expect(
			shouldSuggestFastModel({ ...base, now: t0 + 400 * DAY, record: { answer: 'never', at } }),
		).toBe(false)
		expect(shouldSuggestFastModel({ ...base, record: undefined, modelSetting: 'same' })).toBe(true)
		for (const modelSetting of ['auto', 'claude-haiku-5-5', 'openai/gpt-5.4-mini'])
			expect(shouldSuggestFastModel({ ...base, record: undefined, modelSetting })).toBe(false)
	})
})

describe('the suggestion offers Yes, Not now and Dont ask again', () => {
	const target = { providerId: 'anthropic', model: 'claude-haiku-5-5' }
	async function run(selected: string[] | 'esc', over: { due?: () => boolean } = {}) {
		const record = vi.fn()
		const accept = vi.fn()
		let labels: string[] = []
		const ask: QuestionFn = async (question) => {
			labels = (question.options ?? []).map((o) => o.label)
			return (
				selected === 'esc' ? { kind: 'skipped' } : { kind: 'answer', selectedOptionIds: selected }
			) as never
		}
		await createFastModelOffer({
			ask: () => ask,
			enabled: () => true,
			suggestion: () => target,
			accept,
			record,
			...over,
		}).offer()
		return { record, accept, labels }
	}

	it('shows plain words and records each answer', async () => {
		const yes = await run(['use'])
		expect(yes.labels).toEqual(['Yes', 'Not now', "Don't ask again"])
		expect(yes.accept).toHaveBeenCalledTimes(1)
		expect(yes.record).not.toHaveBeenCalled()
		const later = await run(['later'])
		expect(later.record).toHaveBeenCalledWith('later')
		const never = await run(['never'])
		expect(never.record).toHaveBeenCalledWith('never')
		const esc = await run('esc')
		expect(esc.record).toHaveBeenCalledWith('later')
		expect(esc.accept).not.toHaveBeenCalled()
	})

	it('asks nothing while it is not due', async () => {
		const out = await run(['use'], { due: () => false })
		expect(out.labels).toEqual([])
		expect(out.accept).not.toHaveBeenCalled()
	})
})
