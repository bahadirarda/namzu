import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import {
	DECISION_TEST_WAIT_MS,
	DECISION_WARM_LIMIT_MS,
	DECISION_WARM_WAIT_MS,
} from '../shared/decision-model-protocol.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function setup(env: NodeJS.ProcessEnv = {}, events: DesktopEvent[] = []) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-decision-'))
	directories.push(root)
	const log = join(root, 'requests.ndjson')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, ...env },
		},
		(event) => events.push(event),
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
		machine: 'GeForce RTX 3060, 12 GB · 32 GB memory',
		noLocal: false,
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
	expect(view?.local?.machine).toBe('GeForce RTX 3060, 12 GB · 32 GB memory')
	expect(view?.local?.noLocal).toBe(false)
	expect(view?.local?.computerModels).toBeUndefined()
})

it('admits computer models separately and drops untrusted download hosts or invalid entries', async () => {
	const example = {
		id: 'computer-qwen3-vl-4b',
		model: 'qwen3-vl:4b',
		label: 'Qwen3-VL 4B',
		provider: 'ollama',
		installed: false,
		sizeNote: '3.3 GB',
		downloadOn: 'http://127.0.0.1:11434',
	}
	const installed = {
		id: 'computer-installed:my:small',
		model: 'my:small',
		label: 'my:small',
		provider: 'ollama',
		installed: true,
		sizeBytes: 345,
	}
	const { owner } = await setup({
		FIXTURE_DECISION: JSON.stringify({
			...ANSWER,
			local: {
				...ANSWER.local,
				computerModels: [
					example,
					{ ...installed, downloadOn: 'https://wrong.invalid', extra: 42 },
					{
						...example,
						id: 'computer-demo',
						downloadOn: 'https://wrong.invalid',
					},
					{ ...example, model: 'a\nmodel' },
					{ ...example, model: 'big:cloud' },
					{ ...example, provider: 'other' },
					{ ...example, installed: 'true' },
				],
			},
		}),
		FIXTURE_DECISION_LOCAL: '1',
	})
	const local = (await owner.decisionModel())?.local
	expect(local?.models.map((model) => model.id)).toEqual(['kev-4b'])
	expect(local?.computerModels).toEqual([
		example,
		installed,
		{ ...example, id: 'computer-demo', downloadOn: undefined },
	])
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
	await owner.changeDecisionModel({ place: 'api', kind: 'openai' })
	await expect(owner.changeDecisionModel({ place: 'nowhere' })).rejects.toThrow('Invalid')
	const set = (await requests()).find((request) => request.method === 'namzu/decision/set')
	expect(set?.params).toEqual({ place: 'api', kind: 'openrouter', model: 'm', key: 'fake-value' })
	const sets = (await requests()).filter((request) => request.method === 'namzu/decision/set')
	expect(sets[1]?.params).toEqual({ place: 'api', kind: 'openai' })
	const result = await owner.testDecisionModel()
	expect(result.ok).toBe(true)
	expect(result.uncalibrated).toBe(true)
	expect(result.text).toContain('no probabilities')
})

it('waits longer than the engine does for a model to load, and keeps that room for the test after it', async () => {
	expect(DECISION_WARM_WAIT_MS).toBeGreaterThan(DECISION_WARM_LIMIT_MS)
	expect(DECISION_TEST_WAIT_MS).toBeGreaterThan(DECISION_WARM_LIMIT_MS)
	const { owner } = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	await owner.testDecisionModel({ warm: true })
	await owner.testDecisionModel()
	const tests = request.mock.calls.filter((call) => call[0] === 'namzu/decision/test')
	expect(tests.map((call) => [call[1], call[2]])).toEqual([
		[{ warm: true }, DECISION_WARM_WAIT_MS],
		[{}, DECISION_TEST_WAIT_MS],
	])
})

it('shows how far a download is, and drops a progress notice that does not read', async () => {
	const events: DesktopEvent[] = []
	const { owner } = await setup(
		{ FIXTURE_DECISION: JSON.stringify(ANSWER), FIXTURE_DECISION_LOCAL: '1' },
		events,
	)
	await owner.getDecisionModel({ id: 'kev-4b', url: 'http://127.0.0.1:11434', confirmed: true })
	const progress = events.filter((event) => event.kind === 'decision-progress')
	expect(progress).toEqual([
		{
			kind: 'decision-progress',
			id: 'kev-4b',
			percent: 42,
			completedBytes: 1_134_000_000,
			totalBytes: 2_700_000_000,
		},
	])
})

it('asks the engine to stop a download, and says no when the engine cannot', async () => {
	const without = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	expect(await without.owner.cancelDecisionModelGet('kev-4b')).toBe(false)
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_LOCAL: '1',
	})
	expect(await owner.cancelDecisionModelGet('kev-4b')).toBe(false)
	expect(await owner.cancelDecisionModelGet(42)).toBe(false)
	const asked = (await requests()).filter(
		(request) => request.method === 'namzu/decision/get_cancel',
	)
	expect(asked.map((request) => request.params)).toEqual([{ id: 'kev-4b' }])
})

it('asks the engine to stop a download that is still running when the app closes', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_LOCAL: '1',
		FIXTURE_DECISION_HANG: '1',
	})
	await owner.decisionModel()
	const pending = owner
		.getDecisionModel({ id: 'kev-4b', url: 'http://127.0.0.1:11434', confirmed: true })
		.catch(() => undefined)
	await vi.waitFor(async () =>
		expect((await requests()).some((request) => request.method === 'namzu/decision/get')).toBe(
			true,
		),
	)
	await owner.close()
	await pending
	const asked = (await requests()).filter(
		(request) => request.method === 'namzu/decision/get_cancel',
	)
	expect(asked.map((request) => request.params)).toEqual([{ id: 'kev-4b' }])
})

it('asks the engine whether the offer at the first computer-use step is due, only when it lists it', async () => {
	const none = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	expect(await none.owner.decisionOffer()).toBeNull()
	const due = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_OFFER: 'due',
	})
	expect(await due.owner.decisionOffer()).toEqual({ due: true })
	const quiet = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_OFFER: 'quiet',
	})
	expect(await quiet.owner.decisionOffer()).toEqual({ due: false })
})

it('sends only later or never as the answer to the offer', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_OFFER: 'due',
	})
	await expect(owner.answerDecisionOffer('yes')).rejects.toThrow('Invalid answer.')
	await owner.answerDecisionOffer('never')
	const asked = (await requests()).filter(
		(request) => request.method === 'namzu/decision/offer_answer',
	)
	expect(asked.map((request) => request.params)).toEqual([{ answer: 'never' }])
})

it('asks for the fuller look at this computer only when the offer says yes, and only an engine that makes the offer', async () => {
	const offering = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_OFFER: 'due',
	})
	await offering.owner.decisionModel()
	await offering.owner.decisionModel({ otherGpu: 'yes' })
	await offering.owner.decisionModel({ otherGpu: true })
	const reads = (await offering.requests()).filter(
		(request) => request.method === 'namzu/decision/read',
	)
	expect(reads.map((request) => request.params)).toEqual([{}, {}, { otherGpu: true }])
	// An engine that does not list the offer would refuse the field: it is never sent to it.
	const older = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	await older.owner.decisionModel({ otherGpu: true })
	const olderReads = (await older.requests()).filter(
		(request) => request.method === 'namzu/decision/read',
	)
	expect(olderReads.map((request) => request.params)).toEqual([{}])
})

const SETUP = {
	recipe: 'decision-local',
	title: 'Set up the local decision model',
	message: 'Set up a small local model for Namzu.\nRules: ask me before every command.',
	permissionMode: 'prompt',
	workingLine: 'Setting up in a conversation…',
	model: { id: 'kev-4b', label: 'Kev 4B' },
	idleGraceMs: 45_000,
	maxWatchMs: 1_800_000,
}

it('asks the engine for the prepared setup only when it lists it, and never takes another mode than ask-first', async () => {
	const older = await setup({ FIXTURE_DECISION: JSON.stringify(ANSWER) })
	expect(await older.owner.decisionSetup('decision-local')).toBeNull()
	expect(
		await older.owner.checkDecisionSetup({ recipe: 'decision-local', model: 'kev-4b' }),
	).toBeNull()
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_SETUP: JSON.stringify(SETUP),
	})
	expect(await owner.decisionSetup('decision-local')).toEqual(SETUP)
	await expect(owner.decisionSetup(7)).rejects.toThrow('Invalid setup.')
	expect(
		(await requests())
			.filter((request) => request.method === 'namzu/decision/setup')
			.map((r) => r.params),
	).toEqual([{ recipe: 'decision-local' }])
	// An engine that answers with any other permission mode is not believed.
	const loose = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_SETUP: JSON.stringify({ ...SETUP, permissionMode: 'bypass' }),
	})
	expect(await loose.owner.decisionSetup('decision-local')).toBeNull()
})

it('sends only the recipe, the model and the giving-up reason to the setup check', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_SETUP: JSON.stringify(SETUP),
	})
	const answer = await owner.checkDecisionSetup({
		recipe: 'decision-local',
		model: 'kev-4b',
		giveUp: 'winget is missing',
		extra: 'x',
	})
	await owner.checkDecisionSetup({
		recipe: 'decision-local',
		model: 'kev-4b',
		job: 'setup-1',
		cancel: true,
	})
	expect(answer).toEqual({
		state: 'ready',
		ok: true,
		text: 'Ready: Kev 4B on this computer, answers in about 50 ms.',
	})
	await expect(owner.checkDecisionSetup({ recipe: 3, model: 'kev-4b' })).rejects.toThrow(
		'Invalid setup check.',
	)
	expect(
		(await requests())
			.filter((request) => request.method === 'namzu/decision/setup_check')
			.map((request) => request.params),
	).toEqual([
		{ recipe: 'decision-local', model: 'kev-4b', giveUp: 'winget is missing' },
		{ recipe: 'decision-local', model: 'kev-4b', job: 'setup-1', cancel: true },
	])
})

it('passes the "Use it" choice to the setup check, and nothing the page did not choose', async () => {
	const { owner, requests } = await setup({
		FIXTURE_DECISION: JSON.stringify(ANSWER),
		FIXTURE_DECISION_SETUP: JSON.stringify(SETUP),
	})
	await owner.checkDecisionSetup({ recipe: 'decision-local', model: 'kev-4b', use: true })
	await owner.checkDecisionSetup({ recipe: 'decision-local', model: 'kev-4b', use: false })
	await expect(
		owner.checkDecisionSetup({ recipe: 'decision-local', model: 'kev-4b', use: 'yes' }),
	).rejects.toThrow('Invalid setup check.')
	expect(
		(await requests())
			.filter((request) => request.method === 'namzu/decision/setup_check')
			.map((request) => request.params),
	).toEqual([
		{ recipe: 'decision-local', model: 'kev-4b', use: true },
		{ recipe: 'decision-local', model: 'kev-4b' },
	])
})

const WITH_PLAN = {
	...ANSWER,
	subscriptions: [{ route: 'codex', label: 'ChatGPT plan', privacy: 'Sent to your plan.' }],
}

it('offers a subscription only when the engine declares it can run decisions through one', async () => {
	const without = await setup({ FIXTURE_DECISION: JSON.stringify(WITH_PLAN) })
	expect((await without.owner.decisionModel())?.subscriptions).toBeUndefined()
	const declared = await setup({
		FIXTURE_DECISION: JSON.stringify(WITH_PLAN),
		FIXTURE_DECISION_SUBSCRIPTION: '1',
	})
	expect((await declared.owner.decisionModel())?.subscriptions).toEqual([
		{ route: 'codex', label: 'ChatGPT plan', privacy: 'Sent to your plan.' },
	])
})

it('sends a subscription change only for the one route, and only to an engine that declared it', async () => {
	const declared = await setup({
		FIXTURE_DECISION: JSON.stringify(WITH_PLAN),
		FIXTURE_DECISION_SUBSCRIPTION: '1',
	})
	await declared.owner.changeDecisionModel({ place: 'subscription', route: 'codex', extra: 'x' })
	const sent = (await declared.requests()).filter(
		(request) => request.method === 'namzu/decision/set',
	)
	expect(sent.at(-1)?.params).toEqual({ place: 'subscription', route: 'codex' })
	await expect(
		declared.owner.changeDecisionModel({ place: 'subscription', route: 'anthropic' }),
	).rejects.toThrow('Invalid decision model change.')
	const old = await setup({ FIXTURE_DECISION: JSON.stringify(WITH_PLAN) })
	await expect(
		old.owner.changeDecisionModel({ place: 'subscription', route: 'codex' }),
	).rejects.toThrow('Invalid decision model change.')
})

it('asks about the conversation in front, so a pause is shown for that one, only of an engine that declared the subscription capability', async () => {
	const declared = await setup({
		FIXTURE_DECISION: JSON.stringify(WITH_PLAN),
		FIXTURE_DECISION_SUBSCRIPTION: '1',
	})
	await declared.owner.decisionModel({ sessionId: 'session-9', extra: 'x' })
	await declared.owner.decisionModel({ sessionId: 42 })
	const reads = (await declared.requests()).filter(
		(request) => request.method === 'namzu/decision/read',
	)
	expect(reads.at(-2)?.params).toEqual({ sessionId: 'session-9' })
	expect(reads.at(-1)?.params).toEqual({})
	const old = await setup({ FIXTURE_DECISION: JSON.stringify(WITH_PLAN) })
	await old.owner.decisionModel({ sessionId: 'session-9' })
	const oldReads = (await old.requests()).filter(
		(request) => request.method === 'namzu/decision/read',
	)
	expect(oldReads.at(-1)?.params).toEqual({})
})
