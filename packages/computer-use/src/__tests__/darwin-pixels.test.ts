/**
 * macOS captures physical pixels and takes input in points. The host contract
 * is physical pixels both ways, so the adapter converts at its boundary — or
 * a Retina click aimed by the SDK at pixel (2000, 1000) lands at point
 * (2000, 1000), twice as far from the origin as intended.
 */
import {
	type ToolContext,
	createComputerUseTool,
	generateSessionId,
	generateTurnId,
} from '@namzu/sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import { MacA11yHost } from '../a11y/macos.js'

const spawn = vi.hoisted(() => ({
	commands: [] as Array<{ command: string; args: readonly string[] }>,
	cursor: '700,400',
	/** The backing store `screencapture` writes. */
	capture: { width: 2880, height: 1800 },
	/** What `system_profiler` reports: panel pixels and points. */
	pixels: '2880 x 1800',
	points: '1440 x 900 @ 60.00Hz',
	/** The points, as `x,y`, where the hit test finds a password field. */
	secure: [] as string[],
	/** What the typing and key scripts answer. */
	script: '',
	/** The time each typing or key script was given. */
	limits: [] as (number | undefined)[],
}))

/** A PNG header is all the adapter reads: width and height from IHDR. */
function pngHeader(width: number, height: number): Buffer {
	const header = Buffer.alloc(33)
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0)
	header.writeUInt32BE(width, 16)
	header.writeUInt32BE(height, 20)
	return header
}

vi.mock('node:fs/promises', async (original) => ({
	...(await original<typeof import('node:fs/promises')>()),
	readFile: async () => pngHeader(spawn.capture.width, spawn.capture.height),
	unlink: async () => {},
}))

vi.mock('../util/spawn.js', () => ({
	hasExecutable: async () => true,
	runCommand: async () => ({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 0 }),
	runCommandOrThrow: async (
		command: string,
		args: readonly string[],
		options?: { timeoutMs?: number },
	) => {
		spawn.commands.push({ command, args })
		const hit = /CopyElementAtPosition\(system, (-?\d+), (-?\d+), found\)/.exec(args.join('\n'))
		if (command === 'osascript' && !hit) spawn.limits.push(options?.timeoutMs)
		if (command === 'osascript' && !hit)
			return { stdout: Buffer.from(spawn.script), stderr: Buffer.alloc(0), exitCode: 0 }
		const stdout =
			command === 'system_profiler'
				? JSON.stringify({
						SPDisplaysDataType: [
							{
								spdisplays_ndrvs: [
									{
										_spdisplays_resolution: spawn.points,
										_spdisplays_pixels: spawn.pixels,
									},
								],
							},
						],
					})
				: command === 'cliclick' && args[0] === 'p'
					? spawn.cursor
					: hit && spawn.secure.includes(`${hit[1]},${hit[2]}`)
						? 'password'
						: ''
		return { stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), exitCode: 0, timedOut: false }
	},
}))

const { DarwinAdapter } = await import('../adapters/darwin.js')

beforeEach(() => {
	spawn.commands.length = 0
	spawn.capture = { width: 2880, height: 1800 }
	spawn.pixels = '2880 x 1800'
	spawn.points = '1440 x 900 @ 60.00Hz'
	spawn.secure = []
	spawn.script = ''
	spawn.limits = []
})

function context(): ToolContext {
	return {
		sessionId: generateSessionId(),
		turnId: generateTurnId(),
		workingDirectory: '/',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
}

/** What was spawned, with the password hit test told by the point it asks about. */
const spawned = () =>
	spawn.commands.map(({ command, args }) => {
		const hit = /CopyElementAtPosition\(system, (-?\d+), (-?\d+), found\)/.exec(args.join('\n'))
		return command === 'osascript' && hit ? [`hit ${hit[1]},${hit[2]}`] : [...args]
	})

describe('live panel display geometry', () => {
	const bounds = { x: 0, y: 0, width: 3360, height: 2100 }
	const primary = { id: '1', bounds, workArea: bounds, primary: true, scale: 2 }
	function helper() {
		const host = new MacA11yHost({
			spawnHelper: () => {
				throw new Error('unexpected native call')
			},
		})
		vi.spyOn(host, 'permissions').mockResolvedValue({
			accessibility: true,
			screenCapture: true,
			app: 'Test',
			bundleId: 'test',
			path: '',
			steps: [],
		})
		const list = vi.spyOn(host, 'listDisplays')
		return { ax: { host, prepare: async () => ({ ok: true as const }) }, list }
	}
	it('uses primary backing pixels before a capture without starting another process', async () => {
		const { ax, list } = helper()
		list.mockResolvedValue([{ ...primary, id: '2', scale: 1, primary: false }, primary])
		const adapter = await DarwinAdapter.create({ verifyPointerOwner: true, ax })
		const geometry = { width: 3360, height: 2100, scaleFactor: 2 }
		await expect(adapter.getDisplayGeometry()).resolves.toEqual(geometry)
		await expect(adapter.getDisplayGeometry()).resolves.toEqual(geometry)
		// The adapter keeps nothing of its own: the helper's client holds what the helper announced.
		expect(list).toHaveBeenCalledTimes(2)
		expect(spawn.commands).toEqual([])
	})
	it('gives ordinary Computer Use the display of the helper too, not the system report', async () => {
		const { ax, list } = helper()
		list.mockResolvedValue([primary])
		const adapter = await DarwinAdapter.create({ ax })
		await expect(adapter.getDisplayGeometry()).resolves.toEqual({
			width: 3360,
			height: 2100,
			scaleFactor: 2,
		})
		expect(spawn.commands).toEqual([])
	})
	it.each(['missing', 'duplicate', 'invalid', 'unsupported'])(
		'falls back on %s geometry',
		async (kind) => {
			const { ax, list } = helper()
			if (kind === 'unsupported') list.mockRejectedValue(new Error('unsupported'))
			else if (kind === 'duplicate') list.mockResolvedValue([primary, primary])
			else if (kind === 'invalid') list.mockResolvedValue([{ ...primary, scale: 0 }])
			else list.mockResolvedValue([])
			const adapter = await DarwinAdapter.create({ verifyPointerOwner: true, ax })
			await expect(adapter.getDisplayGeometry()).resolves.toEqual({
				width: 2880,
				height: 1800,
				scaleFactor: 2,
			})
			expect(spawn.commands.map((call) => call.command)).toEqual(['system_profiler'])
		},
	)
})

describe('DarwinAdapter on a Retina display', () => {
	it('reports the capture in physical pixels with its display and scale factor', async () => {
		const adapter = await DarwinAdapter.create()
		const result = await adapter.execute({ type: 'screenshot' })
		expect(result.type).toBe('screenshot')
		if (result.type !== 'screenshot') return
		expect(result.result).toMatchObject({
			width: 2880,
			height: 1800,
			display: { id: 'main', x: 0, y: 0, width: 2880, height: 1800, scaleFactor: 2, primary: true },
		})
		expect(spawn.commands[0]?.args).toContain('-m')
	})

	it('turns physical pixels into points for every input and points back for the cursor', async () => {
		const onPointer = vi.fn()
		const adapter = await DarwinAdapter.create({ onPointer })
		await adapter.execute({ type: 'screenshot' })
		spawn.commands.length = 0
		await adapter.execute({ type: 'mouse_click', at: { x: 2000, y: 1000 }, button: 'left' })
		await adapter.execute({ type: 'mouse_click', at: { x: 2001, y: 999 }, button: 'right' })
		await adapter.execute({ type: 'mouse_move', to: { x: 10, y: 20 } })
		await adapter.execute({
			type: 'mouse_drag',
			from: { x: 100, y: 100 },
			to: { x: 300, y: 500 },
			button: 'left',
		})
		// Each press is looked for a password field first, at the same converted point.
		expect(spawned()).toEqual([
			['hit 1000,500'],
			['c:1000,500'],
			['hit 1001,500'],
			['rc:1001,500'],
			['m:5,10'],
			['hit 50,50'],
			['hit 150,250'],
			['dd:50,50', 'du:150,250'],
		])
		const cursor = await adapter.execute({ type: 'cursor_position' })
		expect(cursor).toEqual({ type: 'cursor_position', point: { x: 1400, y: 800 } })
		expect(onPointer.mock.calls).toEqual([
			[{ kind: 'click', x: 1000, y: 500 }],
			[{ kind: 'click', x: 1001, y: 500 }],
			[{ kind: 'move', x: 5, y: 10 }],
			[{ kind: 'drag', x: 150, y: 250 }],
		])
	})

	it('respects the live screen signal and isolates pointer observers from delivery', async () => {
		const env: NodeJS.ProcessEnv = {}
		let enabled = true
		const onPointer = vi
			.fn()
			.mockImplementationOnce(() => {
				throw new Error('overlay closed')
			})
			.mockRejectedValueOnce(new Error('overlay unavailable'))
		const host = new SubprocessComputerUseHost({
			platform: 'darwin',
			a11y: false,
			env,
			screenSignal: () => enabled,
			onPointer,
		})
		await host.initialize()
		try {
			const click = () =>
				host.execute({ type: 'mouse_click', at: { x: 64, y: 40 }, button: 'left' })
			expect(await click()).toEqual({ type: 'ok' })
			enabled = false
			await click()
			enabled = true
			env.NAMZU_COMPUTER_USE_SCREEN_SIGNAL = 'off'
			await click()
			expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'click', x: 32, y: 20 })
			env.NAMZU_COMPUTER_USE_SCREEN_SIGNAL = 'on'
			expect(await click()).toEqual({ type: 'ok' })
			expect(onPointer).toHaveBeenCalledTimes(2)
		} finally {
			await host.dispose()
		}
	})

	it('converts before any capture using the display geometry', async () => {
		const adapter = await DarwinAdapter.create()
		await adapter.execute({ type: 'mouse_click', at: { x: 2000, y: 1000 }, button: 'left' })
		expect(spawn.commands.map((call) => call.command)).toEqual([
			'system_profiler',
			'osascript',
			'cliclick',
		])
		expect(spawned().slice(1)).toEqual([['hit 1000,500'], ['c:1000,500']])
	})

	it('converts exactly once end to end: screenshot pixel (200, 100) on a 2x display is cliclick point (100, 50)', async () => {
		// A 640x400-point panel captured at 1280x800: the capture fits the
		// model's limits, so a screenshot pixel is a physical pixel and only the
		// adapter's pixels-to-points step stands between the model and cliclick.
		spawn.capture = { width: 1280, height: 800 }
		spawn.pixels = '1280 x 800'
		spawn.points = '640 x 400 @ 60.00Hz'
		const adapter = await DarwinAdapter.create()
		const tool = createComputerUseTool(new SubprocessComputerUseHost({ adapter }), {
			settleMs: 0,
			screenshotAfterActions: false,
		})
		const shot = await tool.execute({ type: 'screenshot' }, context())
		expect(shot.success).toBe(true)
		expect(shot.data).toMatchObject({
			screenshot: {
				width: 1280,
				height: 800,
				display: { width: 1280, height: 800, scaleFactor: 2 },
			},
		})
		spawn.commands.length = 0
		const click = await tool.execute(
			{ type: 'mouse_click', at: { x: 200, y: 100 }, button: 'left' },
			context(),
		)
		expect(click.success).toBe(true)
		expect(spawned()).toEqual([['hit 100,50'], ['c:100,50']])
		expect(spawn.commands.map((call) => call.command)).toEqual(['osascript', 'cliclick'])
		// And back: the cursor at point (100, 50) is screenshot pixel (200, 100).
		spawn.cursor = '100,50'
		const cursor = await tool.execute({ type: 'cursor_position' }, context())
		expect(cursor.output).toContain('(200, 100)')
		spawn.cursor = '700,400'
	})

	it('learns pixels per point from the capture in a scaled mode, not from the panel', async () => {
		// "Looks like 1680x1050" on a 2880x1800 panel: the backing store is
		// 3360x2100, twice the points, although the panel is 2880 wide.
		spawn.capture = { width: 3360, height: 2100 }
		spawn.pixels = '2880 x 1800'
		spawn.points = '1680 x 1050 @ 60.00Hz'
		const adapter = await DarwinAdapter.create()
		const result = await adapter.execute({ type: 'screenshot' })
		expect(result.type === 'screenshot' && result.result.display?.scaleFactor).toBe(2)
		await expect(adapter.getDisplayGeometry()).resolves.toEqual({
			width: 3360,
			height: 2100,
			scaleFactor: 2,
		})
		spawn.commands.length = 0
		await adapter.execute({ type: 'mouse_click', at: { x: 3000, y: 2000 }, button: 'left' })
		expect(spawned()).toEqual([['hit 1500,1000'], ['c:1500,1000']])
	})
})

describe('a password field, without the helper', () => {
	const notSent = { delivery: 'not_delivered', retrySafety: 'safe' }

	it('is not clicked', async () => {
		const adapter = await DarwinAdapter.create()
		spawn.secure = ['1000,500']
		expect(
			await adapter.execute({ type: 'mouse_click', at: { x: 2000, y: 1000 }, button: 'left' }),
		).toMatchObject(notSent)
		expect(spawned().filter(([first]) => first?.startsWith('c:'))).toEqual([])
	})

	it.each(['50,50', '150,250'])('is at neither end of a drag (%s)', async (secure) => {
		const adapter = await DarwinAdapter.create()
		spawn.secure = [secure]
		expect(
			await adapter.execute({
				type: 'mouse_drag',
				from: { x: 100, y: 100 },
				to: { x: 300, y: 500 },
				button: 'left',
			}),
		).toMatchObject(notSent)
		expect(spawned().filter(([first]) => first?.startsWith('dd:'))).toEqual([])
	})

	it.each([
		{ type: 'type_text', text: 'hunter2' },
		{ type: 'key', keys: 'h' },
	] as const)('takes no %s while it has the keyboard', async (action) => {
		const adapter = await DarwinAdapter.create()
		spawn.script = 'password'
		expect(await adapter.execute(action)).toMatchObject(notSent)
		// The one script that looked is the one that would have typed.
		expect(spawn.commands.filter((call) => call.command === 'osascript')).toHaveLength(1)
	})

	it('that takes the keyboard midway ends the text there and what was planned after it', async () => {
		const adapter = await DarwinAdapter.create()
		spawn.script = 'partial'
		expect(await adapter.execute({ type: 'type_text', text: 'name\tsecret' })).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			interrupted: true,
		})
		const scripts = spawn.commands.filter((call) => call.command === 'osascript')
		expect(scripts).toHaveLength(1)
		// The field is looked at again after the Tab, before the rest is typed.
		const script = scripts[0]?.args.join('\n') ?? ''
		expect(script).toContain('keystroke "\t"')
		expect(script.indexOf('return "partial"')).toBeGreaterThan(script.indexOf('keystroke "\t"'))
		expect(script.indexOf('keystroke "secret"')).toBeGreaterThan(script.indexOf('return "partial"'))
	})
})

it('gives a text with tabs and line breaks longer to be typed, and plain text the usual time', async () => {
	const adapter = await DarwinAdapter.create()
	await adapter.execute({ type: 'type_text', text: 'plain words' })
	await adapter.execute({ type: 'type_text', text: 'a\tb\tc\nd' })
	expect(spawn.limits).toEqual([undefined, 15_000 + 3 * 300])
})
