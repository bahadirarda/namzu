import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeFs } from './fs.js'

let work: string
beforeEach(async () => {
	work = await mkdtemp(join(tmpdir(), 'namzu-kernel-fs-test-'))
})
afterEach(async () => {
	await rm(work, { recursive: true, force: true })
})

async function written(name: string): Promise<number> {
	const sink = await nodeFs.openWrite(join(work, name))
	await sink.write(Buffer.from('#!/bin/sh\n'))
	await sink.close()
	return (await stat(join(work, name))).mode
}

// Windows has no execute bits.
describe.skipIf(process.platform === 'win32')('an unpacked engine file', () => {
	it('can be started when it is the terminal helper', async () => {
		expect((await written('spawn-helper')) & 0o100).toBe(0o100)
	})

	it('is a plain file otherwise', async () => {
		expect((await written('bin.js')) & 0o111).toBe(0)
	})
})
