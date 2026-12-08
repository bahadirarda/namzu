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
 * A background command that prints without end, or that never ends, used to
 * run on: the output file stopped growing and the job kept going. Both limits
 * stop the whole process tree and the exit notice names the limit, so the
 * model does not read a plain "stopped" as its own doing.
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
	it('is stopped when its output file reaches the cap, and the notice says why', async () => {
		const registry = new BackgroundJobRegistry({ maxOutputFileBytesPerJob: 4096 })
		const job = registry.start({
			owner: 'o',
			command: 'yes',
			workingDirectory: base,
			outputDirectory: join(base, 'jobs'),
		})
		await registry.waitForExit(job.id)
		const ended = registry.get(job.id)
		expect(ended.status).toBe('killed')
		expect(ended.stoppedBecause).toBe('it printed more than 4096 bytes')
		expect(formatJobExitNotice(ended)).toContain('was stopped: it printed more than 4096 bytes')
		const file = await readFile(job.outputFile as string, 'utf8')
		expect(file).toContain('[stopped: it printed more than 4096 bytes]')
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
