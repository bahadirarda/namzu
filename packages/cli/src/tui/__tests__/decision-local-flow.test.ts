import { describe, expect, it } from 'vitest'

import type { FoundServer } from '../../integrations/decision/local-setup.js'
import {
	DECISION_WHERE_OPTIONS,
	DECISION_WHERE_TITLE,
	DECISION_WHERE_VALUES,
	buildLocalChoices,
	commandNotice,
	pullConfirm,
} from '../decision-local-flow.js'

const ollama = (...names: string[]): FoundServer => ({
	runtime: 'ollama',
	label: 'Ollama',
	url: 'http://127.0.0.1:11434',
	models: names.map((name) => ({ name })),
})
const llamacpp: FoundServer = {
	runtime: 'llamacpp',
	label: 'llama.cpp',
	url: 'http://127.0.0.1:8080',
	models: [],
}
const lmstudio: FoundServer = {
	runtime: 'lmstudio',
	label: 'LM Studio',
	url: 'http://127.0.0.1:1234',
	models: [],
}
const labels = (c: ReturnType<typeof buildLocalChoices>) => c.options.map((o) => o.label)

describe('the first question', () => {
	it('asks where the model should run: an API, this computer, or off', () => {
		expect(DECISION_WHERE_TITLE).toBe('Where should the decision model run?')
		expect(DECISION_WHERE_VALUES).toEqual(['api', 'computer', 'off'])
		expect(DECISION_WHERE_OPTIONS.map((o) => o.label)).toEqual([
			'Through an API',
			'On this computer',
			'Off',
		])
		expect(DECISION_WHERE_OPTIONS[1]?.description).toContain('Nothing leaves it')
	})
})

describe('the list for this computer', () => {
	it('a 24 GB card with Ollama holding nothing: offers the downloads, Kev 4B first and recommended', () => {
		const c = buildLocalChoices({
			servers: [ollama('llama3.2:3b')],
			machine: { gpuGb: 24, runtimes: ['ollama'] },
		})
		expect(labels(c)).toEqual([
			'llama3.2:3b · installed',
			'Download Kev 4B',
			'Download Perplexity Decider Flash',
			'Through an API instead',
			'Not now',
		])
		expect(c.options[1]?.recommended).toBe(true)
		expect(c.defaultIndex).toBe(1)
		expect(c.options[1]?.description).toContain('Fast, good for every point.')
		expect(c.options[1]?.description).toContain('about 2.7 GB')
		expect(c.options[2]?.description).toContain('More accurate, a bit slower.')
		expect(c.candidates[1]).toMatchObject({ kind: 'pull', tag: 'kev:4b-q4_K_M' })
		expect(c.notice).toContain('Found Ollama (127.0.0.1:11434).')
		expect(c.explain).toContain('NVIDIA graphics card with 24 GB')
	})

	it('lists what is already installed, the recommended first, and offers no download then', () => {
		const c = buildLocalChoices({
			servers: [ollama('llama3.2:3b', 'pplx-decider-flash:latest', 'kev:4b-q4_K_M')],
			machine: { gpuGb: 8, runtimes: ['ollama'] },
		})
		expect(labels(c)).toEqual([
			'Kev 4B · installed',
			'Perplexity Decider Flash · installed',
			'llama3.2:3b · installed',
			'Through an API instead',
			'Not now',
		])
		expect(c.options[0]?.recommended).toBe(true)
		expect(c.candidates[0]).toMatchObject({ kind: 'use', model: 'kev:4b-q4_K_M' })
		expect(c.options[2]?.description).toContain('has not measured it')
	})

	it('puts Clef Flash on Ollama last and says to use llama.cpp', () => {
		const c = buildLocalChoices({
			servers: [ollama('clef-flash:latest', 'kev:4b-q4_K_M')],
			machine: { gpuGb: 24, runtimes: ['ollama'] },
		})
		expect(labels(c).slice(0, 2)).toEqual(['Kev 4B · installed', 'Clef Flash · installed'])
		expect(c.options[1]?.recommended).toBeUndefined()
		expect(c.options[1]?.description).toContain('use llama.cpp')
	})

	it('leaves out embedding models', () => {
		const c = buildLocalChoices({
			servers: [ollama('nomic-embed-text:latest')],
			machine: { gpuGb: 8, runtimes: ['ollama'] },
		})
		expect(labels(c).join('|')).not.toContain('nomic')
	})

	it('16 GB or more with llama.cpp: Clef Flash comes with the command to get it', () => {
		const c = buildLocalChoices({
			servers: [llamacpp],
			machine: { gpuGb: 16, runtimes: ['llamacpp'] },
		})
		expect(labels(c)).toEqual([
			'Get Kev 4B for llama.cpp',
			'Get Clef Flash for llama.cpp',
			'Through an API instead',
			'Not now',
		])
		const clef = c.candidates[1]
		expect(clef).toMatchObject({ kind: 'command', runtime: 'llamacpp' })
		if (clef?.kind === 'command') {
			expect(commandNotice(clef)).toBe(
				'To get Clef Flash for llama.cpp, run:\n  llama-server -hf ggml-org/Clef-Flash-GGUF -c 8192 --parallel 1 -ngl 99\nThen choose "On this computer" again.',
			)
		}
	})

	it('LM Studio gets its own command', () => {
		const c = buildLocalChoices({
			servers: [lmstudio],
			machine: { gpuGb: 8, runtimes: ['lmstudio'] },
		})
		const kev = c.candidates[0]
		expect(kev).toMatchObject({ kind: 'command', runtime: 'lmstudio' })
		if (kev?.kind === 'command') expect(kev.command).toBe('lms get ggml-org/Kev-4B-GGUF')
	})

	it('no graphics card: says so plainly, puts the API first, and offers only the click model', () => {
		const c = buildLocalChoices({ servers: [ollama()], machine: { runtimes: ['ollama'] } })
		expect(labels(c)).toEqual(['Through an API instead', 'Download Kev 0.8B', 'Not now'])
		expect(c.options[0]?.recommended).toBe(true)
		expect(c.defaultIndex).toBe(0)
		expect(c.explain).toContain(
			'On this computer only the click choice gets faster; the yes/no points work best through an API.',
		)
		expect(c.candidates[1]).toMatchObject({ kind: 'pull', tag: 'kev:0.8b-q8_0' })
	})

	it('no server found: names where it looked and how to get one, and offers the API', () => {
		const c = buildLocalChoices({ servers: [], machine: { gpuGb: 24, runtimes: [] } })
		expect(c.notice).toBe('No model server was found on this computer.')
		expect(c.explain).toContain(
			'Looked for Ollama (11434), LM Studio (1234), llama.cpp (8080), vLLM (8000).',
		)
		expect(c.explain).toContain('install Ollama (ollama.com)')
		expect(labels(c)).toEqual(['Through an API instead', 'Not now'])
	})
})

describe('a computer too small for a local model', () => {
	it('lists no download, puts the API first and says why', () => {
		const c = buildLocalChoices({
			servers: [ollama()],
			machine: { gpuGb: 24, freeDiskGb: 2, ramGb: 32, runtimes: ['ollama'] },
		})
		expect(labels(c)).toEqual(['Through an API instead', 'Not now'])
		expect(c.options[0]?.recommended).toBe(true)
		expect(c.explain).toContain('2 GB of free disk space')
		expect(c.explain).not.toContain('No model is installed')
	})
})

describe('the question before a download', () => {
	it('shows the size and the licence, and goes back on No', () => {
		const c = buildLocalChoices({
			servers: [ollama()],
			machine: { gpuGb: 8, runtimes: ['ollama'] },
		})
		const pull = c.candidates[0]
		expect(pull?.kind).toBe('pull')
		if (pull?.kind !== 'pull') return
		const ask = pullConfirm(pull)
		expect(ask.title).toBe('Download kev:4b-q4_K_M?')
		expect(ask.notice).toBe(
			'Kev 4B, about 2.7 GB, Apache-2.0. Ollama fetches it into its own model folder; Namzu keeps no copy.',
		)
		expect(ask.options.map((o) => o.label)).toEqual(['Yes', 'No'])
	})
})
