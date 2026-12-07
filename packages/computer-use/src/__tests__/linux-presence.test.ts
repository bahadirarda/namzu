import { describe, expect, it } from 'vitest'
import {
	cannotSeeInputReason,
	createLinuxProbe,
	parseIdleMillis,
	parseMouseLocation,
	parseMutterIdle,
} from '../foreground/linux-probes.js'
import { CANNOT_SEE_INPUT_LINE } from '../presence/notice.js'

type Answers = Record<string, { exitCode?: number; stdout: string }>

function fakeRun(answers: Answers) {
	const asked: string[] = []
	return {
		asked,
		run: async (command: string, args: readonly string[]) => {
			const key = [command, ...args].join(' ')
			asked.push(key)
			const hit = answers[key] ?? answers[command]
			if (!hit) throw new Error(`spawn ${command} ENOENT`)
			return { exitCode: hit.exitCode ?? 0, stdout: hit.stdout }
		},
	}
}
const has =
	(...names: string[]) =>
	async (name: string) =>
		names.includes(name)

describe('reading the person on Linux', () => {
	it('parses the idle readers', () => {
		expect(parseIdleMillis('1534\n')).toBe(1534)
		expect(parseIdleMillis('not a number')).toBeUndefined()
		expect(parseMutterIdle('(uint64 4821,)\n')).toBe(4821)
		expect(parseMutterIdle('(4821,)')).toBe(4821)
		expect(parseMutterIdle('Error')).toBeUndefined()
		expect(parseMouseLocation('X=12\nY=-3\nSCREEN=0\nWINDOW=1\n')).toEqual({ x: 12, y: -3 })
	})

	it('reads idle time, the front application and the pointer on X11', async () => {
		const { run } = fakeRun({
			xprintidle: { stdout: '250\n' },
			'xdotool getactivewindow getwindowpid': { stdout: '4242\n' },
			'xdotool getmouselocation --shell': { stdout: 'X=5\nY=6\n' },
		})
		const probe = createLinuxProbe({
			displayServer: 'x11',
			run,
			has: has('xprintidle', 'xdotool'),
			exeOf: async () => 'gedit',
		})
		await probe.start()
		expect(await probe.read()).toEqual({
			idleMs: 250,
			front: { hwnd: 'pid:4242', pid: 4242, exe: 'gedit' },
			cursor: { x: 5, y: 6 },
		})
		// Escape cannot be seen without a global key grab, and the probe says so.
		expect(probe.escape).toBe(false)
	})

	it('falls back to xssstate, then to the GNOME idle monitor', async () => {
		const x = createLinuxProbe({
			displayServer: 'x11',
			run: fakeRun({ 'xssstate -i': { stdout: '90' } }).run,
			has: has('xssstate'),
		})
		await x.start()
		expect((await x.read()).idleMs).toBe(90)
		const w = createLinuxProbe({
			displayServer: 'wayland',
			run: fakeRun({ gdbus: { stdout: '(uint64 77,)' } }).run,
			has: has('gdbus'),
			activePid: async () => 99,
			exeOf: async () => 'nautilus',
		})
		await w.start()
		expect(await w.read()).toEqual({
			idleMs: 77,
			front: { hwnd: 'pid:99', pid: 99, exe: 'nautilus' },
		})
	})

	it('says it cannot see the input where nothing reports idle time', async () => {
		const probe = createLinuxProbe({
			displayServer: 'wayland',
			run: fakeRun({}).run,
			has: has('gdbus'),
		})
		await expect(probe.start()).rejects.toThrow(CANNOT_SEE_INPUT_LINE)
		await expect(
			createLinuxProbe({ displayServer: 'x11', run: fakeRun({}).run, has: has() }).start(),
		).rejects.toThrow(/xprintidle/)
		expect(cannotSeeInputReason('wayland')).toContain('Wayland')
	})

	it('has no front application where the display server and the tree both stay silent', async () => {
		const probe = createLinuxProbe({
			displayServer: 'wayland',
			run: fakeRun({ gdbus: { stdout: '(uint64 1,)' } }).run,
			has: has('gdbus'),
		})
		await probe.start()
		expect((await probe.read()).front).toBeNull()
	})
})
