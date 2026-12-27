import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { blobPath, hashBytes, putBlob } from '../manifest.js'
import { FileCheckpointStore } from '../store.js'

/** Run once, after a history's manifests are read and before its bodies are listed. */
let beforeListing: (() => Promise<void>) | undefined

vi.mock('../manifest.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../manifest.js')>()
	return {
		...actual,
		listBlobs: async (root: string) => {
			const run = beforeListing
			beforeListing = undefined
			await run?.()
			return actual.listBlobs(root)
		},
	}
})

let cwd: string
let historyRoot: string

beforeEach(async () => {
	cwd = await mkdtemp(join(tmpdir(), 'namzu-history-'))
	historyRoot = join(cwd, '.namzu', 'file-history')
})

afterEach(async () => {
	beforeListing = undefined
	await rm(cwd, { recursive: true, force: true })
})

const TURN = '019a0000-0000-7000-8000-000000000001'

const exists = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	)

describe('the sweep of bodies nothing names', () => {
	it('keeps the bodies another store saved and named after the history was read', async () => {
		const file = join(cwd, 'a.txt')
		await writeFile(file, 'before')
		beforeListing = async () => {
			const other = new FileCheckpointStore(historyRoot, cwd)
			await other.snapshot(file, { turnId: TURN, tool: 'edit', toolUseId: 'call' })
			await writeFile(file, 'after')
			await other.settle(file, { ok: true, first: true, turnId: TURN })
		}

		await new FileCheckpointStore(historyRoot, cwd).open()

		expect(await exists(blobPath(historyRoot, hashBytes(Buffer.from('before'))))).toBe(true)
		expect(await exists(blobPath(historyRoot, hashBytes(Buffer.from('after'))))).toBe(true)
	})

	it('still removes a body no manifest names', async () => {
		const sha = await putBlob(historyRoot, Buffer.from('left behind'))

		await new FileCheckpointStore(historyRoot, cwd).open()

		expect(await exists(blobPath(historyRoot, sha))).toBe(false)
	})
})
