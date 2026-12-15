import { describe, expect, it } from 'vitest'

import {
	CURATED_DECISION_MODELS,
	curatedForInstalledName,
	findCuratedDecisionModel,
	modelGetCommand,
	recommendLocalModels,
} from '../models.js'

describe('the curated list', () => {
	it('has unique ids, a licence word and a size note on every row', () => {
		const ids = CURATED_DECISION_MODELS.map((m) => m.id)
		expect(new Set(ids).size).toBe(ids.length)
		for (const model of CURATED_DECISION_MODELS) {
			expect(model.licence).not.toBe('')
			expect(model.sizeNote).toMatch(/^about /)
			expect(model.serves.length).toBeGreaterThan(0)
			// Every row can be got somehow: an Ollama tag or a GGUF repository.
			expect(model.ollamaTag ?? model.gguf).toBeTruthy()
		}
	})

	it('leaves out the model measured near chance on these questions', () => {
		expect(JSON.stringify(CURATED_DECISION_MODELS).toLowerCase()).not.toContain('laya')
	})

	it('knows an installed model by its tag, with or without the default tag', () => {
		expect(curatedForInstalledName('kev:4b-q4_K_M')?.id).toBe('kev-4b')
		expect(curatedForInstalledName('pplx-decider-flash:latest')?.id).toBe('pplx-decider-flash')
		expect(curatedForInstalledName('PPLX-decider-flash')?.id).toBe('pplx-decider-flash')
		expect(curatedForInstalledName('llama3.2:3b')).toBeUndefined()
	})
})

describe('what suits a machine', () => {
	it('a 24 GB card with llama.cpp: Kev 4B first, then Decider Flash, then Clef Flash', () => {
		const rec = recommendLocalModels({ gpuGb: 24, runtimes: ['ollama', 'llamacpp'] })
		expect(rec.ids).toEqual(['kev-4b', 'pplx-decider-flash', 'clef-flash'])
		expect(rec.apiAdvised).toBe(false)
	})

	it('a 24 GB card without llama.cpp does not offer Clef Flash', () => {
		expect(recommendLocalModels({ gpuGb: 24, runtimes: ['ollama'] }).ids).toEqual([
			'kev-4b',
			'pplx-decider-flash',
		])
	})

	it('an 8 GB card: Kev 4B and Decider Flash, even with llama.cpp', () => {
		const rec = recommendLocalModels({ gpuGb: 8, runtimes: ['ollama', 'llamacpp'] })
		expect(rec.ids).toEqual(['kev-4b', 'pplx-decider-flash'])
		expect(rec.headline).toContain('8 GB')
	})

	it('no card: only the click choice gets faster, and the API is advised', () => {
		const rec = recommendLocalModels({ runtimes: ['ollama'] })
		expect(rec.ids).toEqual(['kev-0.8b'])
		expect(rec.apiAdvised).toBe(true)
		expect(rec.headline).toContain('only the click choice gets faster')
		expect(rec.headline).toContain('through an API')
		expect(recommendLocalModels({ gpuGb: 4, runtimes: [] }).apiAdvised).toBe(true)
	})
})

describe('the command for a server Namzu does not download for', () => {
	it('gives llama.cpp and LM Studio their own command, and none for a model with no GGUF', () => {
		const kev = findCuratedDecisionModel('kev-4b')
		expect(kev && modelGetCommand(kev, 'llamacpp')).toBe(
			'llama-server -hf ggml-org/Kev-4B-GGUF -c 8192 --parallel 1 -ngl 99',
		)
		expect(kev && modelGetCommand(kev, 'lmstudio')).toBe('lms get ggml-org/Kev-4B-GGUF')
		const pplx = findCuratedDecisionModel('pplx-decider-flash')
		expect(pplx && modelGetCommand(pplx, 'llamacpp')).toBeUndefined()
	})
})
