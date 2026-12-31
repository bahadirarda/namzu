import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

/** Bringing over another program's setup is written part by part, and each part is told. */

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

async function harness() {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-operator-import-'))
	directories.push(directory)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_IMPORT: '1' },
		},
		() => {},
		directory,
	)
	owners.push(owner)
	return owner
}

const own = { id: 'claude:user:hooks', names: ['Stop: notify'] }
const gone = { id: 'claude:project:mcp', names: ['docs', 'search'], projectId: 'not-open' }

it('tells what was written when a later part cannot be', async () => {
	const owner = await harness()
	expect(await owner.applySetupImport([own, gone])).toEqual({
		imported: [own],
		failed: [
			{ name: 'docs', reason: 'That project is not open any more.' },
			{ name: 'search', reason: 'That project is not open any more.' },
		],
	})
})

it('goes on with the other parts after one that cannot be written', async () => {
	const owner = await harness()
	expect((await owner.applySetupImport([gone, own])).imported).toEqual([own])
})

it('fails as a whole when nothing was written', async () => {
	const owner = await harness()
	await expect(owner.applySetupImport([gone])).rejects.toThrow('That project is not open any more.')
})
