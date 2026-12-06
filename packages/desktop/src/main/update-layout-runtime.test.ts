import { describe, expect, it } from 'vitest'
import { LayoutRuntime, type LayoutRuntimeDeps } from './update-layout-runtime.js'
import { isSelfCheck, noteText, notesFor, selfCheckText } from './update-layout-runtime.js'
import { parseHelperAnswer, prepareArgs } from './update-layout-tools.js'
import { parseCurrentFile } from './update-layout.js'

const file = (text: string) => parseCurrentFile(text)

describe('the health check answer', () => {
	it('prints exactly the two lines the helper reads', () => {
		expect(selfCheckText('0.8.48')).toBe('namzu-app/0.8.48\nengine-protocol 1\n')
		expect(isSelfCheck(['x', '--self-check', '--user-data-dir=y'])).toBe(true)
		expect(isSelfCheck(['x'])).toBe(false)
	})
})

describe('what the last switch says', () => {
	it('tells a rollback once and an update once', () => {
		const f = file(
			'{"current":"0.8.47","previous":"0.8.46","state":"ok","failed":[{"version":"0.8.48","reason":"exited-early","at":1}]}',
		)
		const first = notesFor(f, '0.8.47', new Set())
		expect(first.map((n) => n.kind).sort()).toEqual(['rolled-back', 'updated'])
		expect(first.find((n) => n.kind === 'rolled-back')?.text).toBe(
			noteText('rolled-back', '0.8.48'),
		)
		expect(notesFor(f, '0.8.47', new Set(['rolled-back:0.8.48', 'updated:0.8.47']))).toEqual([])
	})
	it('says nothing for a first install or an unreadable file', () => {
		expect(notesFor(file('{"current":"0.8.47","state":"ok"}'), '0.8.47', new Set())).toEqual([])
		expect(notesFor(undefined, '0.8.47', new Set())).toEqual([])
	})
})

describe('the helper commands', () => {
	it('reads the last JSON line', () => {
		expect(parseHelperAnswer('noise\n{"ok":true,"x":1}\n')).toEqual({ ok: true })
		expect(parseHelperAnswer('{"ok":false,"code":"verify-failed","message":"m"}')).toEqual({
			ok: false,
			code: 'verify-failed',
			message: 'm',
		})
		expect(parseHelperAnswer('nothing')).toBeUndefined()
	})
	it('builds prepare and health-only arguments', () => {
		const base = { helper: 'h', root: 'R', version: '1.2.3', engineProtocol: '1-1', cwd: 'c' }
		expect(
			prepareArgs({
				...base,
				archive: 'A',
				archiveSha512: 'a'.repeat(128),
				manifestDigest: 'b'.repeat(64),
			}),
		).toEqual([
			'--prepare',
			'--install',
			'R',
			'--version',
			'1.2.3',
			'--archive',
			'A',
			'--archive-sha512',
			'a'.repeat(128),
			'--manifest-digest',
			'b'.repeat(64),
			'--engine-protocol',
			'1-1',
		])
		expect(prepareArgs(base)).toEqual([
			'--health',
			'--install',
			'R',
			'--version',
			'1.2.3',
			'--engine-protocol',
			'1-1',
		])
	})
})

describe('ending the trial', () => {
	const root = 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu'
	function make(initial: string, launcherWritesOk = true) {
		let state = initial
		const calls: string[][] = []
		const timers: (() => void)[] = []
		const quits: string[][] = []
		const runtime = new LayoutRuntime({
			layout: { root, version: '0.8.48' },
			feedBase: () => undefined,
			resourcesPath: `${root}\\app-0.8.48\\resources`,
			fetchText: async () => ({ status: 404, text: '' }),
			download: {} as never,
			readFile: () => JSON.stringify({ current: '0.8.48', previous: '0.8.47', state }),
			exists: () => false,
			cwd: 'C:\\Temp',
			pid: 1,
			relaunchArgs: () => [],
			readSeen: () => [],
			writeSeen: () => undefined,
			setTimer: (run) => timers.push(run),
			hashFile: async () => undefined,
			tools: {
				execFile: (file, args, _o, done) => {
					calls.push([file, ...args])
					if (launcherWritesOk && args[0]?.startsWith('--launcher-mark-good=')) state = 'ok'
					done(null, '{"ok":true}')
					return undefined
				},
				execFileSync: (file, args) => {
					quits.push([file, ...args])
				},
			},
		} satisfies LayoutRuntimeDeps)
		return { runtime, calls, timers, quits }
	}
	it('marks the version good once the window is shown and the engine is ready, then updates the entry', async () => {
		const { runtime, calls } = make('trial')
		runtime.onTimeline('window_shown')
		expect(calls).toEqual([])
		runtime.onTimeline('engine_ready')
		await new Promise((done) => setImmediate(done))
		await new Promise((done) => setImmediate(done))
		expect(calls[0]).toEqual([`${root}\\Namzu.exe`, '--launcher-mark-good=0.8.48'])
		expect(calls[1]?.slice(1)).toEqual([
			'--record-version',
			'--install',
			root,
			'--version',
			'0.8.48',
		])
	})
	it('does nothing for a version that is not on trial', async () => {
		const { runtime, calls } = make('ok')
		runtime.onTimeline('window_shown')
		runtime.onTimeline('engine_ready')
		await new Promise((done) => setImmediate(done))
		expect(calls).toEqual([])
	})
	it('falls back to the timer when no engine reports ready', async () => {
		const { runtime, calls, timers } = make('trial')
		runtime.onTimeline('window_shown')
		expect(timers).toHaveLength(1)
		timers[0]?.()
		await new Promise((done) => setImmediate(done))
		expect(calls[0]?.[1]).toBe('--launcher-mark-good=0.8.48')
	})

	it('tells the launcher about a normal quit after the window was shown and before the trial ended', () => {
		const { runtime, quits } = make('trial')
		runtime.onTimeline('window_shown')
		runtime.onQuit()
		expect(quits).toEqual([[`${root}\\Namzu.exe`, '--launcher-quit-clean=0.8.48']])
	})
	it('does not report a quit when no window was ever shown (that stays a failed start)', () => {
		const { runtime, quits } = make('trial')
		runtime.onQuit()
		expect(quits).toEqual([])
	})
	it('does not report a quit once the trial ended well, or for a version not on trial', () => {
		const good = make('trial')
		good.runtime.onTimeline('window_shown')
		good.runtime.onTimeline('engine_ready')
		good.runtime.onQuit()
		expect(good.quits).toEqual([])
		const ok = make('ok')
		ok.runtime.onTimeline('window_shown')
		ok.runtime.onQuit()
		expect(ok.quits).toEqual([])
	})
	it('still reports a quit while the mark-good call has not yet changed the file', () => {
		const { runtime, quits } = make('trial', false)
		runtime.onTimeline('window_shown')
		// The trial is being ended, but the launcher has not written `ok` yet when the quit comes.
		runtime.onTimeline('engine_ready')
		runtime.onQuit()
		expect(quits).toEqual([[`${root}\\Namzu.exe`, '--launcher-quit-clean=0.8.48']])
	})
})
