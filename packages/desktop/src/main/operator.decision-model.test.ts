import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function setup(env: NodeJS.ProcessEnv = {}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-decision-'))
	directories.push(root)
	const log = join(root, 'requests.ndjson')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, ...env },
		},
		() => {},
		root,
	)
	owners.push(owner)
	await owner.openProject(process.cwd())
	const requests = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
	return { owner, requests }
}

const ANSWER = {
	place: 'off',
	points: { notify: 'off', memory: 'off', skill: 'off', pick: 'off', goal: 'off' },
	switchedOff: false,
	local: {
		gpuGb: 12,
		headline: 'An NVIDIA graphics card with 12 GB was found.',
		apiAdvised: false,
		servers: [{ runtime: 'ollama', label: 'Ollama', url: 'http://127.0.0.1:11434', models: [] }],
		models: [
			{
				id: 'kev-4b',
				label: 'Kev 4B',
				summary: 'Fast, good for every point.',
				sizeNote: 'about 2.7 GB',
				licence: 'Apache-2.0',
				recommended: true,
				downloadOn: 'http://127.0.0.1:11434',
			},
		],
	},
}

it('says nothing, and asks nothing, when the engine does not list the section', async () => {
	const { owner, requests } = await setup()
	expect(await owner.decisionModel()).toBeNull()
	expect((await requests()).some((request) => request.method.startsWith('namzu/decision/'))).toBe(
		false,
	)
})

it('offers a model on this computer only when the engine declares it can download one', async () => {
	const without = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	const apiOnly = await without.owner.decisionModel()
	expect(apiOnly?.place).toBe('off')
	expect(apiOnly?.local).toBeUndefined()
	const withLocal = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_LOCAL: '1',
	})
	const view = await withLocal.owner.decisionModel()
	expect(view?.local?.models.map((model) => model.id)).toEqual(['kev-4b'])
	expect(view?.local?.models[0]?.recommended).toBe(true)
})

it('refuses to download without the person’s yes and sends only what it was given', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_LOCAL: '1',
	})
	await expect(
		owner.getDecisionModel({ id: 'kev-4b', url: 'http://127.0.0.1:11434', confirmed: false }),
	).rejects.toThrow('Confirm the download first.')
	expect(
		(await requests().catch(() => [])).some((request) => request.method === 'namzu/decision/get'),
	).toBe(false)
	const done = await owner.getDecisionModel({
		id: 'kev-4b',
		url: 'http://127.0.0.1:11434',
		confirmed: true,
	})
	expect(done).toEqual({ ok: true, name: 'kev:4b-q4_K_M', text: 'Downloaded Kev 4B (2.7 GB).' })
	const asked = (await requests()).filter((request) => request.method === 'namzu/decision/get')
	expect(asked[0]?.params).toEqual({ id: 'kev-4b', url: 'http://127.0.0.1:11434', confirmed: true })
})

it('passes only known fields of a change and reads the test in plain words', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_UNCALIBRATED: '1',
	})
	await owner.changeDecisionModel({
		place: 'api',
		kind: 'openrouter',
		model: 'm',
		key: 'fake-value',
		extra: 'dropped',
	})
	await expect(owner.changeDecisionModel({ place: 'nowhere' })).rejects.toThrow('Invalid')
	const set = (await requests()).find((request) => request.method === 'namzu/decision/set')
	expect(set?.params).toEqual({ place: 'api', kind: 'openrouter', model: 'm', key: 'fake-value' })
	const result = await owner.testDecisionModel()
	expect(result.ok).toBe(true)
	expect(result.uncalibrated).toBe(true)
	expect(result.text).toContain('no probabilities')
})
