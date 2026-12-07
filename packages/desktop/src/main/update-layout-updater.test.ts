import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { DownloadFs } from './update-download.js'
import { LayoutUpdater, type LayoutUpdaterDeps } from './update-layout-updater.js'

const body = Buffer.from('app archive '.repeat(100))
const sha512 = createHash('sha512').update(body).digest('hex')
const root = 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu'
const feedText = (version: string) =>
	JSON.stringify({
		schema: 1,
		version,
		archive: { name: `Namzu-app-${version}.zip`, size: body.length, sha512 },
		manifestDigest: 'c'.repeat(64),
	})

function make(
	over: {
		feed?: string
		status?: number
		files?: Record<string, string>
		running?: string
		tools?: LayoutUpdaterDeps['tools']
		fetchText?: LayoutUpdaterDeps['fetchText']
	} = {},
) {
	const files = new Map(Object.entries(over.files ?? {}))
	const removed: string[] = []
	const fs: DownloadFs = {
		size: async (p) => (files.has(p) ? files.get(p)?.length : undefined),
		open: async () => {
			throw new Error('not used')
		},
		rename: async () => undefined,
		remove: async (p) => {
			removed.push(p)
		},
		mkdir: async () => undefined,
		sha512: async () => sha512,
		freeBytes: async () => undefined,
	}
	const events: string[] = []
	const lines: string[] = []
	const updater = new LayoutUpdater({
		layout: { root, version: over.running ?? '0.8.47' },
		feedBase: () => 'https://example.test/desktop-latest/',
		resourcesPath: `${root}\\app-0.8.47\\resources`,
		fetchText:
			over.fetchText ??
			(async () => ({ status: over.status ?? 200, text: over.feed ?? feedText('0.8.48') })),
		record: (line) => lines.push(line),
		download: {
			fetch: async () => new Response(new Uint8Array(body)),
			fs,
			now: () => 0,
			dirname: (p) => p,
		},
		readFile: (p) => files.get(p),
		exists: (p) => files.has(p),
		cwd: 'C:\\Temp',
		tools: over.tools,
	} satisfies LayoutUpdaterDeps)
	updater.autoDownload = false
	for (const e of [
		'checking-for-update',
		'update-available',
		'update-not-available',
		'update-downloaded',
		'error',
	])
		updater.on(e, (info) =>
			events.push(
				`${e}${info && typeof info === 'object' && 'version' in info ? `:${(info as { version: string }).version}` : ''}`,
			),
		)
	return { updater, events, files, removed, lines }
}

describe('the layout updater', () => {
	it('offers a newer version', async () => {
		const { updater, events } = make()
		await updater.checkForUpdates()
		expect(events).toEqual(['checking-for-update', 'update-available:0.8.48'])
		expect(updater.pending?.version).toBe('0.8.48')
	})
	it('says not available for the running or an older version', async () => {
		const { updater, events } = make({ running: '0.8.48' })
		await updater.checkForUpdates()
		expect(events.at(-1)).toBe('update-not-available:0.8.48')
	})
	it('does not offer a version that failed here, or one under a pause', async () => {
		const failed = JSON.stringify({
			current: '0.8.47',
			state: 'ok',
			failed: [{ version: '0.8.48', reason: 'exited-early', at: 1 }],
		})
		const a = make({ files: { [`${root}\\current.json`]: failed } })
		await a.updater.checkForUpdates()
		expect(a.events.at(-1)).toBe('update-not-available:0.8.48')
		const paused = JSON.stringify({ current: '0.8.47', state: 'ok', paused: '0.8.48' })
		const b = make({ files: { [`${root}\\current.json`]: paused } })
		await b.updater.checkForUpdates()
		expect(b.events.at(-1)).toBe('update-not-available:0.8.48')
	})
	it('maps a missing feed file to the code the controller knows', async () => {
		const { updater, events } = make({ status: 404 })
		await expect(updater.checkForUpdates()).rejects.toMatchObject({
			code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
		})
		expect(events.at(-1)).toBe('error')
	})
	it('keeps why the feed could not be reached, in words with no address in them', async () => {
		const failure = Object.assign(new Error('fetch failed for https://example.test/x'), {
			name: 'TypeError',
			cause: { code: 'ENOTFOUND' },
		})
		const { updater, lines } = make({
			fetchText: async () => {
				throw failure
			},
		})
		await expect(updater.checkForUpdates()).rejects.toMatchObject({ code: 'ERR_UPDATER_NETWORK' })
		expect(lines).toEqual(['feed unreachable (TypeError ENOTFOUND)'])
	})
	it('refuses an unreadable feed', async () => {
		const { updater } = make({ feed: '{}' })
		await expect(updater.checkForUpdates()).rejects.toMatchObject({ code: 'ERR_UPDATER_FEED' })
	})
	it('treats a version already unpacked and marked whole as downloaded', async () => {
		const { updater, events } = make({ files: { [`${root}\\app-0.8.48\\.ready`]: 'x' } })
		await updater.checkForUpdates()
		await updater.downloadUpdate()
		expect(events.at(-1)).toBe('update-downloaded:0.8.48')
		await expect(updater.stage()).resolves.toMatchObject({ ok: true })
	})
	it('hands the helper the archive under the file name the feed gives it (the helper reads the format from the extension)', async () => {
		const calls: string[][] = []
		const { updater } = make({
			tools: {
				execFile: (_file, args, _options, done) => {
					calls.push(args)
					done(null, '{"ok":true}')
					return undefined
				},
			},
		})
		await updater.checkForUpdates()
		await expect(updater.stage()).resolves.toMatchObject({ ok: true })
		const archive = calls[0]?.[calls[0].indexOf('--archive') + 1]
		expect(archive).toBe(`${root}\\staging\\download\\Namzu-app-0.8.48.zip`)
	})
	it('cannot install from inside the app', () => {
		expect(() => make().updater.quitAndInstall()).toThrow()
	})
})

describe('the layout updater checks the feed conditionally', () => {
	function conditional(answers: Array<{ status: number; text?: string; etag?: string }>) {
		const sent: Array<Record<string, string> | undefined> = []
		const { updater, events } = make()
		const deps = (updater as unknown as { deps: LayoutUpdaterDeps }).deps
		deps.fetchText = async (_url, headers) => {
			sent.push(headers)
			const answer = answers.shift() ?? { status: 304 }
			return {
				status: answer.status,
				text: answer.text ?? '',
				...(answer.etag ? { etag: answer.etag } : {}),
			}
		}
		return { updater, events, sent }
	}

	it('sends no validators the first time and If-None-Match afterwards', async () => {
		const { updater, sent } = conditional([
			{ status: 200, text: feedText('0.8.47'), etag: '"abc"' },
			{ status: 304 },
		])
		await updater.checkForUpdates()
		await updater.checkForUpdates()
		expect(sent).toEqual([{}, { 'If-None-Match': '"abc"' }])
	})

	it('answers a 304 for a current feed as up to date', async () => {
		const { updater, events } = conditional([
			{ status: 200, text: feedText('0.8.47'), etag: '"abc"' },
			{ status: 304 },
		])
		await updater.checkForUpdates()
		await updater.checkForUpdates()
		expect(events.filter((e) => e.startsWith('update-not-available'))).toHaveLength(2)
	})

	it('still offers a newer cached feed after a 304', async () => {
		const { updater, events } = conditional([
			{ status: 200, text: feedText('0.8.48'), etag: '"abc"' },
			{ status: 304 },
		])
		await updater.checkForUpdates()
		await updater.checkForUpdates()
		expect(events.filter((e) => e === 'update-available:0.8.48')).toHaveLength(2)
	})

	it('takes a changed feed from a 200', async () => {
		const { updater, events } = conditional([
			{ status: 200, text: feedText('0.8.47'), etag: '"abc"' },
			{ status: 200, text: feedText('0.8.49'), etag: '"def"' },
		])
		await updater.checkForUpdates()
		await updater.checkForUpdates()
		expect(events).toContain('update-available:0.8.49')
	})

	it('treats an unexpected 304 with nothing cached as a feed error', async () => {
		const { updater } = conditional([{ status: 304 }])
		await expect(updater.checkForUpdates()).rejects.toMatchObject({ code: 'ERR_UPDATER_HTTP' })
	})
})
