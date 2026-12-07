import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../shared/update-protocol.js'
import type { DownloadFs } from './update-download.js'
import { LayoutUpdater, type LayoutUpdaterDeps } from './update-layout-updater.js'
import { pollIntervalMs } from './update-schedule.js'
import { UpdateController, firstCheckDelayMs } from './updater.js'

const root = 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu'
const feedText = (version: string) =>
	JSON.stringify({
		schema: 1,
		version,
		archive: { name: `Namzu-app-${version}.zip`, size: 10, sha512: 'a'.repeat(128) },
		manifestDigest: 'c'.repeat(64),
	})

type Answer = { status: number; text: string; etag?: string } | Error

/** The real controller on the real layout updater; only the network and the disk are fake. */
function rig(running: string, answers: Answer[]) {
	let served = 0
	const swapLines: string[] = []
	const records: { event: string; details?: Record<string, unknown> }[] = []
	const states: UpdateState[] = []
	const fs: DownloadFs = {
		size: async () => undefined,
		open: async () => {
			throw new Error('not used')
		},
		rename: async () => undefined,
		remove: async () => undefined,
		mkdir: async () => undefined,
		sha512: async () => 'a'.repeat(128),
		freeBytes: async () => undefined,
	}
	const updater = new LayoutUpdater({
		layout: { root, version: running },
		feedBase: () => 'https://example.test/desktop-latest/',
		resourcesPath: `${root}\\app-${running}\\resources`,
		fetchText: async (_url, headers) => {
			const answer = answers[Math.min(served, answers.length - 1)]
			served += 1
			if (answer instanceof Error) throw answer
			// A server answers 304 to the validators it handed out.
			if (answer.status === 200 && headers?.['If-None-Match'] === answer.etag)
				return { status: 304, text: '' }
			return answer
		},
		record: (line) => swapLines.push(line),
		download: {
			fetch: async () => new Response(new Uint8Array(10)),
			fs,
			now: () => 0,
			dirname: (p) => p,
		},
		readFile: () => undefined,
		exists: () => false,
		cwd: 'C:\\Temp',
	} satisfies LayoutUpdaterDeps)
	const controller = new UpdateController({
		updater: () => updater,
		enabled: true,
		autoDownload: () => false,
		currentVersion: running,
		feed: { provider: 'generic', url: 'https://example.test/desktop-latest/' },
		layout: true,
		mainBlockers: () => [],
		shutdown: async () => undefined,
		relaunch: () => undefined,
		broadcast: (state) => states.push(state),
		record: (event, details) => records.push({ event, details }),
	})
	controller.start()
	return { controller, records, states, swapLines, served: () => served }
}

const ok = (version: string) => ({ status: 200, text: feedText(version), etag: `"${version}"` })
const failures = (r: { records: { event: string; details?: Record<string, unknown> }[] }) =>
	r.records.filter((entry) => entry.event === 'update_failed')

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a routine update check', () => {
	it('shows nothing and logs no failure when the feed has the running version, then 304', async () => {
		const r = rig('0.8.58', [ok('0.8.58')])
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		await vi.advanceTimersByTimeAsync(pollIntervalMs)
		expect(r.served()).toBe(2)
		expect(r.swapLines).toContain('feed not modified (0.8.58)')
		expect(r.states).toEqual([])
		expect(r.controller.state).toEqual({ status: 'idle' })
		expect(failures(r)).toEqual([])
		const checks = r.records.filter((entry) => entry.event === 'update_check')
		expect(checks).toHaveLength(2)
		expect(checks[1].details?.detail).toContain('no newer version')
	})

	it('moves to available for a newer version without any error', async () => {
		const r = rig('0.8.58', [ok('0.8.59')])
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(r.controller.state).toEqual({ status: 'available', version: '0.8.59' })
		expect(failures(r)).toEqual([])
	})

	it('reports a network failure once, with a plain message, then recovers quietly', async () => {
		const r = rig('0.8.58', [new Error('getaddrinfo ENOTFOUND example.test'), ok('0.8.58')])
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(r.controller.state).toMatchObject({ status: 'error' })
		expect(failures(r)).toHaveLength(1)
		expect(failures(r)[0].details).toMatchObject({ stage: 'idle' })
		await vi.advanceTimersByTimeAsync(2 * 60_000 + 1)
		expect(r.controller.state).toEqual({ status: 'idle' })
		expect(failures(r)).toHaveLength(1)
	})
})
