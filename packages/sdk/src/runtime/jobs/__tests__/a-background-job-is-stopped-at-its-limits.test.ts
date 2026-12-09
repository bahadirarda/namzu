import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { formatJobExitNotice } from '../../query/steering.js'
import {
	BACKGROUND_TIMEOUT_ENV,
	BackgroundJobRegistry,
	backgroundTimeoutFromEnv,
} from '../registry.js'

/**
 * A background command that prints more than the output file holds keeps
 * running; the file stops growing and says so, and so does the exit notice. A
 * command that outlives its wall-clock limit is stopped, and the notice names
 * the limit, so the model does not read a plain "stopped" as its own doing.
 */

const skip = process.platform === 'win32'
const dirs: string[] = []
let base: string

beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'namzu-job-limits-'))
	dirs.push(base)
})
afterEach(async () => {
	vi.useRealTimers()
	vi.unstubAllEnvs()
	await removeTempDirs(dirs)
	dirs.length = 0
})

describe.skipIf(skip)('a background job that prints without end', () => {
	it('keeps running past the output file cap, stops writing, and the notice says so', async () => {
		const registry = new BackgroundJobRegistry({ maxOutputFileBytesPerJob: 4096 })
		const job = registry.start({
			owner: 'o',
			command: 'head -c 20000 /dev/zero | tr "\\0" x; echo done',
			workingDirectory: base,
			outputDirectory: join(base, 'jobs'),
		})
		await registry.waitForExit(job.id)
		const ended = registry.get(job.id)
		expect(ended.status).toBe('exited')
		expect(ended.exitCode).toBe(0)
		expect(ended.outputNotKept).toBe('output past 4096 bytes was not kept')
		expect(formatJobExitNotice(ended)).toContain('; output past 4096 bytes was not kept.')
		const file = await readFile(job.outputFile as string, 'utf8')
		expect(file.endsWith('\n[output past 4096 bytes was not kept]\n')).toBe(true)
		expect(file.length).toBeLessThan(4096 + 100)
	})
})

describe.skipIf(skip)('a background job with a wall-clock limit', () => {
	it('is not limited unless the variable or the call sets one', () => {
		expect(backgroundTimeoutFromEnv({})).toBeUndefined()
		expect(backgroundTimeoutFromEnv({ [BACKGROUND_TIMEOUT_ENV]: '' })).toBeUndefined()
		expect(backgroundTimeoutFromEnv({ [BACKGROUND_TIMEOUT_ENV]: '0' })).toBeUndefined()
		expect(backgroundTimeoutFromEnv({ [BACKGROUND_TIMEOUT_ENV]: 'soon' })).toBeUndefined()
		expect(backgroundTimeoutFromEnv({ [BACKGROUND_TIMEOUT_ENV]: '1500' })).toBe(1500)
	})

	it('is stopped when the time is up, and the notice names the limit', async () => {
		vi.stubEnv(BACKGROUND_TIMEOUT_ENV, '120000')
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const registry = new BackgroundJobRegistry()
		const job = registry.start({ owner: 'o', command: 'sleep 60', workingDirectory: base })
		await vi.advanceTimersByTimeAsync(119_999)
		expect(registry.get(job.id).status).toBe('running')
		await vi.advanceTimersByTimeAsync(1)
		await registry.waitForExit(job.id)
		const ended = registry.get(job.id)
		expect(ended.status).toBe('killed')
		expect(formatJobExitNotice(ended)).toContain(
			`was stopped: it ran longer than its 2 min limit (${BACKGROUND_TIMEOUT_ENV})`,
		)
	})

	it('leaves a job that ends first alone', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const registry = new BackgroundJobRegistry()
		const job = registry.start({
			owner: 'o',
			command: 'true',
			workingDirectory: base,
			timeoutMs: 5000,
		})
		await registry.waitForExit(job.id)
		await vi.advanceTimersByTimeAsync(10_000)
		const ended = registry.get(job.id)
		expect(ended.status).toBe('exited')
		expect(ended.stoppedBecause).toBeUndefined()
		expect(formatJobExitNotice(ended)).not.toContain('was stopped')
	})
})
