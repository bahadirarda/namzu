import { describe, expect, it } from 'vitest'
import type { DecisionModelView } from '../shared/decision-model-protocol.js'
import { readDecisionModel, readDecisionProgress } from '../shared/decision-model-protocol.js'
import {
	API_KIND_LABELS,
	DECISION_POINT_ROWS,
	EMPTY_API_DRAFT,
	TYPED_SERVICE_PRIVACY_LINE,
	apiDraftChange,
	apiDraftProblem,
	availablePlaces,
	downloadLine,
	getConfirmation,
	localModelAction,
	machineLine,
	modelInUse,
	otherInstalledModels,
	pointNote,
	privacyLine,
} from './decision-model-model.js'
import { decisionReadyRow } from './first-run-model.js'

const local = {
	gpuGb: 12,
	headline: 'An NVIDIA graphics card with 12 GB was found.',
	apiAdvised: false,
	servers: [
		{
			runtime: 'ollama',
			label: 'Ollama',
			url: 'http://127.0.0.1:11434',
			models: [{ name: 'kev:4b-q4_K_M', curatedId: 'kev-4b' }, { name: 'llama3:8b' }],
		},
	],
	models: [
		{
			id: 'kev-4b',
			label: 'Kev 4B',
			summary: 'Fast.',
			sizeNote: 'about 2.7 GB',
			licence: 'Apache-2.0',
			recommended: true,
			installedOn: 'http://127.0.0.1:11434',
			installedName: 'kev:4b-q4_K_M',
		},
		{
			id: 'pplx-decider-flash',
			label: 'Perplexity Decider Flash',
			summary: 'More accurate.',
			sizeNote: 'about 5.6 GB',
			licence: 'Apache-2.0',
			recommended: false,
			downloadOn: 'http://127.0.0.1:11434',
		},
		{
			id: 'clef-flash',
			label: 'Clef Flash',
			summary: 'Large.',
			sizeNote: 'about 10 GB',
			licence: 'Apache-2.0',
			recommended: false,
			command: 'llama-server -hf ggml-org/Clef-Flash-GGUF',
		},
	],
}

const view = (patch: Partial<DecisionModelView> = {}): DecisionModelView => ({
	place: 'off',
	points: { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' },
	switchedOff: false,
	...patch,
})

describe('the places', () => {
	it('offer On this computer only when the engine declared it can run a model there', () => {
		expect(availablePlaces(view())).toEqual(['api', 'off'])
		expect(availablePlaces(view({ local }))).toEqual(['api', 'local', 'off'])
	})

	it('says the OpenAI option sends excerpts to OpenAI', () => {
		expect(TYPED_SERVICE_PRIVACY_LINE).toMatch(/sent to \w+/u)
	})

	it('say where questions go, in plain words', () => {
		expect(privacyLine('off')).toContain('Nothing is sent')
		expect(privacyLine('local')).toBe('Nothing leaves this computer.')
		expect(privacyLine('api')).toContain('sent to the service you connect')
	})
})

describe('the points', () => {
	it('carry the plain labels', () => {
		expect(DECISION_POINT_ROWS.map((row) => row.label)).toEqual([
			'Tell me when a reply needs me',
			'Remember what matters',
			'Offer to save a skill',
			'Choose the control to click',
			'Check that a goal is really met',
		])
	})

	it('say when a point only takes notes', () => {
		expect(pointNote('shadow')).toContain('Only taking notes')
		expect(pointNote('on')).toBeUndefined()
	})
})

describe('the connection form', () => {
	it('names what is missing before it saves', () => {
		expect(apiDraftProblem(EMPTY_API_DRAFT)).toBe('Enter the model name.')
		expect(apiDraftProblem({ ...EMPTY_API_DRAFT, kind: 'azure' })).toBe(
			'Enter the resource address.',
		)
		expect(
			apiDraftProblem({ ...EMPTY_API_DRAFT, kind: 'azure', endpoint: 'http://x', deployment: 'd' }),
		).toBe('The address starts with https://.')
		expect(apiDraftProblem({ ...EMPTY_API_DRAFT, model: 'vendor/model' })).toBeUndefined()
	})

	it('lets an OpenAI connection leave the model and the key empty', () => {
		expect(API_KIND_LABELS['openai']).toBe('OpenAI (your API key)')
		expect(apiDraftProblem({ ...EMPTY_API_DRAFT, kind: 'openai' })).toBeUndefined()
		expect(apiDraftChange({ ...EMPTY_API_DRAFT, kind: 'openai' })).toEqual({
			place: 'api',
			kind: 'openai',
		})
		expect(apiDraftChange({ ...EMPTY_API_DRAFT, kind: 'openai', model: ' m ', key: 'k' })).toEqual({
			place: 'api',
			kind: 'openai',
			model: 'm',
			key: 'k',
		})
	})

	it('sends only the fields its kind uses and never trims a key', () => {
		expect(
			apiDraftChange({
				...EMPTY_API_DRAFT,
				kind: 'http',
				url: ' https://x ',
				model: '',
				key: ' k ',
			}),
		).toEqual({ place: 'api', kind: 'http', url: 'https://x', key: ' k ' })
		expect(
			apiDraftChange({
				...EMPTY_API_DRAFT,
				kind: 'azure',
				endpoint: 'https://a',
				deployment: 'd',
				model: 'ignored',
			}),
		).toEqual({ place: 'api', kind: 'azure', endpoint: 'https://a', deployment: 'd' })
	})
})

describe('the models on this computer', () => {
	it('say what each button does', () => {
		const [installed, downloadable, byHand] = local.models
		expect(localModelAction(installed as never)).toEqual({
			kind: 'use',
			url: 'http://127.0.0.1:11434',
			name: 'kev:4b-q4_K_M',
		})
		expect(localModelAction(downloadable as never)).toEqual({
			kind: 'get',
			url: 'http://127.0.0.1:11434',
		})
		expect(localModelAction(byHand as never).kind).toBe('command')
	})

	it('show the size before a download and mark the one in use', () => {
		expect(getConfirmation(local.models[1] as never)).toContain('about 5.6 GB')
		const using = view({
			place: 'local',
			local,
			connection: {
				kind: 'local',
				label: 'On this computer: kev',
				model: 'kev:4b-q4_K_M',
				hasKey: false,
			},
		})
		expect(modelInUse(using, local.models[0] as never)).toBe(true)
		expect(modelInUse(using, local.models[1] as never)).toBe(false)
	})

	it('list what is already installed beyond the curated models, and say what was found', () => {
		expect(otherInstalledModels(local).map((item) => item.name)).toEqual(['llama3:8b'])
		expect(machineLine(local)).toBe('An NVIDIA graphics card with 12 GB was found. Found Ollama.')
		expect(machineLine({ ...local, servers: [] })).toContain('No model server was found')
	})
})

describe('what the engine answers', () => {
	it('keeps only the shape it knows and drops local when the engine sent none', () => {
		const read = readDecisionModel({
			place: 'local',
			points: { notify: 'on', memory: 'shadow', bogus: 'on' },
			connection: { kind: 'local', label: 'On this computer: kev', hasKey: false, secret: 'x' },
			switchedOff: false,
			local,
		})
		expect(read?.points.notify).toBe('on')
		expect(read?.points.memory).toBe('shadow')
		expect(read?.points.pick).toBe('off')
		expect(read?.connection).toEqual({
			kind: 'local',
			label: 'On this computer: kev',
			hasKey: false,
		})
		expect(read?.local?.models).toHaveLength(3)
		expect(readDecisionModel({ nonsense: true })).toBeNull()
		expect(readDecisionModel({ place: 'off', points: {} })?.local).toBeUndefined()
	})
})

describe('the first-run row', () => {
	it('appears only once a decision model is connected', () => {
		expect(decisionReadyRow(null)).toBeUndefined()
		expect(decisionReadyRow(view())).toBeUndefined()
		expect(
			decisionReadyRow(
				view({
					place: 'api',
					connection: { kind: 'openrouter', label: 'Through an API: OpenRouter', hasKey: true },
				}),
			),
		).toEqual({ name: 'Decision model', detail: 'Through an API: OpenRouter' })
	})
})

describe('the download line', () => {
	it('says how far a download is, with the size, and falls back to a plain line', () => {
		expect(downloadLine('Kev 4B')).toBe('Downloading Kev 4B. This can take a few minutes.')
		expect(
			downloadLine('Kev 4B', {
				percent: 37,
				completedBytes: 1_000_000_000,
				totalBytes: 2_700_000_000,
			}),
		).toBe('Downloading Kev 4B: 37% (1.0 GB of 2.7 GB).')
	})
})

describe('model names from a local port', () => {
	it('drops a name with an escape sequence or a very long one, and keeps the rest', () => {
		const read = readDecisionModel({
			place: 'off',
			points: {},
			local: {
				headline: 'x',
				servers: [
					{
						runtime: 'ollama',
						label: 'Ollama',
						url: 'http://127.0.0.1:11434',
						models: [
							{ name: 'good:1b' },
							{ name: '\u001b[31mred\u001b[0m' },
							{ name: '\u001b]0;title\u0007x' },
							{ name: 'a'.repeat(201) },
							{ name: 'line\nbreak' },
						],
					},
				],
				models: [],
			},
		})
		expect(read?.local?.servers[0]?.models.map((model) => model.name)).toEqual(['good:1b'])
	})
})

describe('the download progress notice', () => {
	it('reads a whole notice and drops one that is not', () => {
		expect(
			readDecisionProgress({ id: 'kev-4b', percent: 42.9, completedBytes: 5, totalBytes: 10 }),
		).toEqual({ id: 'kev-4b', percent: 42, completedBytes: 5, totalBytes: 10 })
		expect(readDecisionProgress({ id: 'kev-4b', percent: 'many' })).toBeNull()
		expect(readDecisionProgress({ percent: 1, completedBytes: 1, totalBytes: 2 })).toBeNull()
		expect(readDecisionProgress(null)).toBeNull()
	})
})
