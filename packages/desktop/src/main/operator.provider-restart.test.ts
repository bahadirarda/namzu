import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { namedFailureSentence } from '../shared/named-failures.js'
import { Operator } from './operator.js'

const directories: string[] = []
const owners: Operator[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function setup(message = '', extraEnv: Record<string, string> = {}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-provider-restart-'))
	directories.push(root)
	const log = join(root, 'requests.jsonl')
	const failing = join(root, 'not-configured')
	await writeFile(failing, message)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_LIST_PROVIDER: 'Fixture provider',
				FIXTURE_NOT_CONFIGURED_FILE: failing,
				...extraEnv,
			},
		},
		() => {},
		root,
	)
	owners.push(owner)
	const methods = async () =>
		(await readFile(log, 'utf8').catch(() => ''))
			.split('\n')
			.filter(Boolean)
			.map((line) => (JSON.parse(line) as { method?: string }).method)
	return { owner, methods }
}

it('looks again once when the engine says a provider is not configured, and the read then succeeds', async () => {
	const { owner, methods } = await setup()
	const view = await owner.openProject(process.cwd())
	const models = await owner.models(view.id, 'fixture')
	expect(models.models.length).toBeGreaterThan(0)
	const seen = await methods()
	const refresh = seen.indexOf('namzu/providers/refresh')
	const firstModels = seen.indexOf('namzu/providers/models')
	expect(firstModels).toBeGreaterThanOrEqual(0)
	expect(refresh).toBeGreaterThan(firstModels)
	expect(seen.lastIndexOf('namzu/providers/models')).toBeGreaterThan(refresh)
})

it('shows the engine answer when looking again does not help', async () => {
	const { owner, methods } = await setup('', { FIXTURE_REFRESH_KEEPS_FAILING: '1' })
	const view = await owner.openProject(process.cwd())
	await expect(owner.models(view.id, 'fixture')).rejects.toThrow(/not configured/)
	expect((await methods()).filter((method) => method === 'namzu/providers/refresh')).toHaveLength(1)
})

it('looks again once when the engine lists no provider at all, and takes the second empty list as the answer', async () => {
	const root = await mkdtemp(join(tmpdir(), 'namzu-provider-empty-'))
	directories.push(root)
	const log = join(root, 'requests.jsonl')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, FIXTURE_PROVIDER_SETUP: '1' },
		},
		() => {},
		root,
	)
	owners.push(owner)
	const view = await owner.openProject(process.cwd())
	expect((await owner.providers(view.id)).available).toEqual([])
	expect((await owner.providers(view.id)).available).toEqual([])
	const methods = (await readFile(log, 'utf8'))
		.split('\n')
		.filter(Boolean)
		.map((line) => (JSON.parse(line) as { method?: string }).method)
	// One look-again for the engine, however many empty lists follow: the status read ran three times (the first
	// answer, its repeat, and the second call's single read).
	expect(methods.filter((method) => method === 'namzu/providers/refresh')).toHaveLength(1)
	expect(
		methods.filter((method) => method === 'namzu/providers/status').length,
	).toBeGreaterThanOrEqual(3)
})

it('names a sign-in that could not be read apart from a provider that is not set up', () => {
	const unreadable = namedFailureSentence(
		'Your Claude sign-in could not be read right now. Try again, or sign in again.',
		'namzu/providers/models',
	)
	const missing = namedFailureSentence(
		'This provider is not configured. Set it up in Namzu first.',
		'namzu/providers/models',
	)
	expect(unreadable).toContain('could not be read right now')
	expect(unreadable).not.toMatch(/not set up/i)
	expect(missing).toContain('not set up yet')
})
