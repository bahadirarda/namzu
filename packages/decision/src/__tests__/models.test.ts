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

describe('what suits a machine: memory, disk, Apple silicon', () => {
	it('an Apple silicon Mac with 16 GB or more: Kev 4B, said as expected, not measured', () => {
		const rec = recommendLocalModels({
			appleSiliconGb: 16,
			ramGb: 16,
			freeDiskGb: 100,
			runtimes: [],
		})
		expect(rec.ids).toEqual(['kev-4b'])
		expect(rec.apiAdvised).toBe(false)
		expect(rec.headline).toContain('not been measured on a Mac')
	})

	it('an Apple silicon Mac with 8 GB is treated as having no usable card', () => {
		const rec = recommendLocalModels({ appleSiliconGb: 8, ramGb: 8, runtimes: [] })
		expect(rec.noLocal).toBe(true)
	})

	it('a card with 8 GB but under 6 GB of free disk: nothing to download, the API', () => {
		const rec = recommendLocalModels({ gpuGb: 12, ramGb: 32, freeDiskGb: 4, runtimes: ['ollama'] })
		expect(rec.ids).toEqual([])
		expect(rec.noLocal).toBe(true)
		expect(rec.apiAdvised).toBe(true)
		expect(rec.headline).toContain('4 GB of free disk')
	})

	it('under 8 GB of memory: nothing to download, even with a big card', () => {
		const rec = recommendLocalModels({ gpuGb: 24, ramGb: 6, runtimes: [] })
		expect(rec.noLocal).toBe(true)
		expect(rec.headline).toContain('6 GB of memory')
	})

	it('no card and 8 GB of memory: no local model; with 16 GB: the small one for clicks', () => {
		expect(recommendLocalModels({ ramGb: 8, freeDiskGb: 50, runtimes: [] }).noLocal).toBe(true)
		const rec = recommendLocalModels({ ramGb: 16, freeDiskGb: 50, otherGpu: true, runtimes: [] })
		expect(rec.ids).toEqual(['kev-0.8b'])
		expect(rec.apiAdvised).toBe(true)
		expect(rec.noLocal).toBeUndefined()
	})

	it('an unknown memory or disk never blocks a model', () => {
		expect(recommendLocalModels({ gpuGb: 24, runtimes: [] }).ids[0]).toBe('kev-4b')
		expect(recommendLocalModels({ runtimes: [] }).ids).toEqual(['kev-0.8b'])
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
