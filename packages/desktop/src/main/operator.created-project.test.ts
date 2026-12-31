import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { tmpRoot } from './test-temp-root.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

function setup(env: NodeJS.ProcessEnv = {}) {
	const root = tmpRoot('namzu-created-root-')
	const path = tmpRoot('namzu-created-folder-')
	directories.push(root, path)
	const events: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...env },
		},
		(event) => events.push(event),
		root,
	)
	owners.push(owner)
	return { owner, path, events }
}

describe('openCreatedProject', () => {
	it('gives the row before the engine starts, trusted and connecting, then becomes ready', async () => {
		const { owner, path, events } = setup()
		let release: () => void = () => undefined
		const held = new Promise<void>((resolve) => {
			release = resolve
		})
		const { row, ready } = await owner.openCreatedProject(path, held)
		expect(row.status).toBe('connecting')
		expect(row.trusted).toBe(true)
		expect(row.path).toBe(path)
		// The engine has not started: the listing still shows the row connecting.
		expect(owner.listProjects().find((item) => item.id === row.id)?.status).toBe('connecting')
		release()
		const done = await ready
		expect(done.id).toBe(row.id)
		expect(done.status).toBe('ready')
		expect(done.trusted).toBe(true)
		const states = events
			.filter((event) => event.kind === 'connection')
			.map((event) => (event.kind === 'connection' ? event.project.status : ''))
		expect(states[0]).toBe('connecting')
		expect(states.at(-1)).toBe('ready')
	})

	it('leaves the row in its error state, not removed, when the engine cannot start', async () => {
		const root = tmpRoot('namzu-created-root-')
		const path = tmpRoot('namzu-created-folder-')
		directories.push(root, path)
		const owner = new Operator(
			{ program: process.execPath, args: ['-e', 'process.exit(1)'], env: { ...process.env } },
			() => undefined,
			root,
		)
		owners.push(owner)
		const { row, ready } = await owner.openCreatedProject(path)
		await ready
		expect(owner.listProjects().find((item) => item.id === row.id)?.status).toBe('error')
	})

	it('trusts a folder the engine reports untrusted, because Desktop made it', async () => {
		const marker = tmpRoot('namzu-created-untrusted-')
		directories.push(marker)
		const { owner, path } = setup({ FIXTURE_UNTRUSTED_FILE: marker })
		const { ready } = await owner.openCreatedProject(path)
		expect((await ready).trusted).toBe(true)
	})
})
