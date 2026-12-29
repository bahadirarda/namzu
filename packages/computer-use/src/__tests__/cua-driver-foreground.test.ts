/**
 * A window action the driver cannot deliver in the background is retried in
 * the foreground, but only through the ladder, and the model is told.
 */
import { describe, expect, it } from 'vitest'
import { CuaDriverAdapter } from '../adapters/cua-driver/adapter.js'
import { FOREGROUND_NEVER_TEXT } from '../foreground/types.js'
import {
	type FakeServerScript,
	type ToolCall,
	fakeSpawner,
	pngHeader,
	toolResult,
} from './fake-mcp-process.js'
import { FakeMonitor, baseState, makeLadder } from './foreground-fakes.js'

const refusal = (code: string, text: string) => ({
	result: {
		isError: true,
		structuredContent: { code },
		content: [{ type: 'text', text }],
	},
})

function driver(
	click: (call: ToolCall) => unknown,
	ladderOptions: Parameters<typeof makeLadder>[0] = {},
) {
	const made = makeLadder(ladderOptions)
	const script: FakeServerScript = {
		tool: (call) => {
			switch (call.name) {
				case 'list_windows':
					return toolResult({
						windows: [
							{
								window_id: 0x111,
								pid: 42,
								title: 'Notes',
								app_name: 'editor.exe',
								bounds: { x: 100, y: 80, width: 1200, height: 700 },
								z_index: 1,
							},
						],
					})
				case 'get_window_state':
					return toolResult(
						{
							pid: 42,
							window_id: 0x111,
							window_bounds: { x: 100, y: 80, width: 1200, height: 700 },
							screenshot_width: 1200,
							screenshot_height: 700,
							elements: [
								{
									element_index: 0,
									element_token: 'e0',
									role: 'Button',
									label: 'Save',
									enabled: true,
									actions: ['invoke'],
								},
							],
						},
						[
							{
								type: 'image',
								data: pngHeader(1200, 700).toString('base64'),
								mimeType: 'image/png',
							},
						],
					)
				case 'click':
				case 'scroll':
				case 'type_text':
					return click(call) as never
				default:
					return toolResult({})
			}
		},
	}
	const spawner = fakeSpawner(script)
	const adapter = new CuaDriverAdapter({
		executable: '/cache/cua-driver.exe',
		env: {},
		spawnProcess: spawner.spawnProcess,
		requestTimeoutMs: 1_000,
		startTimeoutMs: 1_000,
		settle: async () => undefined,
		foreground: made.ladder,
	})
	const calls = () => spawner.processes.flatMap((p) => p.toolCalls)
	return { adapter, calls, ...made }
}

const CLICK = {
	type: 'mouse_click',
	at: { x: 10, y: 10 },
	button: 'left',
} as const

describe('foreground fallback for window input', () => {
	it('retries a background refusal in the foreground through the ladder, and says so', async () => {
		const { adapter, calls, monitor } = driver((call) =>
			call.arguments.delivery_mode === 'foreground'
				? toolResult({
						effect: 'unverifiable',
						delivery: { mode: 'foreground' },
					})
				: refusal('background_unavailable', 'needs real focus'),
		)
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, CLICK)
		// A click's effects (focus, a caret) are not in the controls, so a still window proves nothing about it.
		expect(result).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		// What was there before was put back, so there is nothing to tell.
		expect(result?.detail).toBeUndefined()
		expect(monitor.calls).toEqual(['state', 'state', 'begin', 'state', 'end'])
		const clicks = calls().filter((call) => call.name === 'click')
		expect(clicks.map((call) => call.arguments.delivery_mode)).toEqual([undefined, 'foreground'])
		await adapter.dispose()
	})

	it('sends the scroll point only on the foreground retry, never in the background', async () => {
		const { adapter, calls } = driver((call) =>
			call.arguments.delivery_mode === 'foreground'
				? toolResult({ effect: 'unverifiable', delivery: { mode: 'foreground' } })
				: refusal('background_unavailable', 'needs real focus'),
		)
		const shot = await adapter.captureWindow('0x111')
		await adapter.executeWindow(shot.captureId, {
			type: 'scroll',
			at: { x: 40, y: 50 },
			direction: 'down',
			amount: 4,
		})
		const scrolls = calls().filter((call) => call.name === 'scroll')
		expect(scrolls.map((call) => call.arguments)).toEqual([
			{ scope: 'window', pid: 42, window_id: 0x111, direction: 'down', amount: 4 },
			{
				scope: 'window',
				pid: 42,
				window_id: 0x111,
				direction: 'down',
				amount: 4,
				x: 40,
				y: 50,
				delivery_mode: 'foreground',
			},
		])
		await adapter.dispose()
	})

	it('does not fall back when the user will not give up the screen: nothing is sent, and the blocker is named', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: 0 })
		const { adapter, calls } = driver(() => refusal('background_occluded', 'covered'), {
			monitor,
			approve: async () => 'deny',
		})
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, CLICK)
		expect(result).toMatchObject({
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(result?.detail).toMatch(/did not allow editor to use the screen/i)
		expect(calls().filter((call) => call.name === 'click')).toHaveLength(1)
		await adapter.dispose()
	})

	it('never goes to the foreground for a program with higher rights', async () => {
		const { adapter, calls, monitor } = driver(() => refusal('background_uipi_blocked', 'uipi'))
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, CLICK)
		expect(result).toMatchObject({
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(result?.detail).toMatch(/higher rights/)
		expect(calls().filter((call) => call.name === 'click')).toHaveLength(1)
		// One read of the person's input before the background send; no screen burst.
		expect(monitor.calls).toEqual(['state'])
		await adapter.dispose()
	})

	it('under never, a background refusal is not retried on the screen: one driver call, nothing raised, the setting named', async () => {
		const { adapter, calls, monitor, fs } = driver(
			() => refusal('background_unavailable', 'needs real focus'),
			{ policy: () => 'never' },
		)
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, CLICK)
		expect(result).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
		expect(result?.detail).toContain(FOREGROUND_NEVER_TEXT)
		expect(calls().filter((call) => call.name === 'click')).toHaveLength(1)
		// Only the read of the person's input before the background send; no burst, no raise.
		expect(monitor.calls).toEqual(['state'])
		expect(fs.files.size).toBe(0)
		await adapter.dispose()
	})

	it('under never, a model-requested foreground typing is refused before the driver is called', async () => {
		const { adapter, calls, monitor } = driver(() => toolResult({ effect: 'unverifiable' }), {
			policy: () => 'never',
		})
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'hi',
			delivery_mode: 'foreground',
		})
		expect(result).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
		expect(result?.detail).toContain(FOREGROUND_NEVER_TEXT)
		expect(calls().filter((call) => call.name === 'type_text')).toHaveLength(0)
		expect(monitor.calls).toEqual([])
		await adapter.dispose()
	})

	it('sends a model-requested foreground typing through the ladder as well', async () => {
		const { adapter, monitor, calls } = driver(() => toolResult({ effect: 'unverifiable' }))
		const shot = await adapter.captureWindow('0x111')
		await adapter.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'hi',
			delivery_mode: 'foreground',
		})
		expect(monitor.calls).toContain('begin')
		expect(calls().find((call) => call.name === 'type_text')?.arguments).toMatchObject({
			delivery_mode: 'foreground',
		})
		await adapter.dispose()
	})

	it('reports a burst the user interrupted as unconfirmed and unsafe to repeat', async () => {
		const monitor = new FakeMonitor()
		monitor.during = { inputs: 1, escapes: 0 }
		const { adapter } = driver(() => toolResult({ effect: 'unverifiable' }), {
			monitor,
		})
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, {
			type: 'key',
			keys: 'ENTER',
			delivery_mode: 'foreground',
		})
		expect(result).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			// Nothing planned on this key follows it.
			interrupted: true,
		})
		expect(result?.detail).toMatch(/used the keyboard or mouse/)
		await adapter.dispose()
	})

	it.each([
		{ inputs: 1, interrupted: true },
		{ inputs: 0, interrupted: undefined },
	])(
		'keeps what an edit control reads, and ends the batch where the person typed too ($inputs)',
		async ({ inputs, interrupted }) => {
			const monitor = new FakeMonitor()
			monitor.during = { inputs, escapes: 0 }
			let text = 'Dear Ann, '
			const { adapter, ladder } = driver(
				(call) => {
					text += String(call.arguments.text)
					return toolResult({ effect: 'unverifiable' })
				},
				{ monitor },
			)
			ladder.editText = async () => ({
				found: true,
				reason: '',
				done: true,
				hwnd: '0x9',
				text,
				len: text.length,
				seen: '',
			})
			const shot = await adapter.captureWindow('0x111')
			const result = await adapter.executeWindow(shot.captureId, {
				type: 'type_text',
				text: 'hello',
				delivery_mode: 'foreground',
			})
			expect(result?.interrupted).toBe(interrupted)
			expect(result?.readBack?.observed).toContain('Dear Ann, hello')
			expect(result?.delivery).toBe(interrupted ? 'delivered_unverified' : 'delivered_verified')
			if (interrupted) expect(result?.detail).toMatch(/used the keyboard or mouse/)
			await adapter.dispose()
		},
	)

	it('sends no further part of a scroll the person reached into', async () => {
		const monitor = new FakeMonitor()
		monitor.during = { inputs: 1, escapes: 0 }
		const { adapter, calls } = driver(
			(call) =>
				call.arguments.delivery_mode === 'foreground'
					? toolResult({ effect: 'unverifiable' })
					: refusal('background_unavailable', 'needs real focus'),
			{ monitor },
		)
		const shot = await adapter.captureWindow('0x111')
		const result = await adapter.executeWindow(shot.captureId, {
			type: 'scroll',
			at: { x: 1, y: 1 },
			direction: 'down',
			amount: 120,
		})
		expect(result).toMatchObject({ interrupted: true })
		expect(
			calls().filter(
				(call) => call.name === 'scroll' && call.arguments.delivery_mode === 'foreground',
			),
		).toHaveLength(1)
		await adapter.dispose()
	})

	it.each([
		['window', 'answer'],
		['window', 'error'],
		['display', 'answer'],
		['display', 'error'],
	])(
		'does not say nothing was sent when a later part of a %s scroll is refused by %s',
		async (scope, how) => {
			let parts = 0
			const { adapter, calls } = driver(() => {
				if (++parts === 1) return toolResult({ effect: 'unverifiable' })
				return how === 'answer'
					? toolResult({ effect: 'refused' })
					: refusal('background_uipi_blocked', 'higher rights')
			})
			const action = { type: 'scroll', at: { x: 1, y: 1 }, direction: 'down', amount: 150 } as const
			const result =
				scope === 'window'
					? await adapter.executeWindow((await adapter.captureWindow('0x111')).captureId, action)
					: await adapter.execute(action)
			expect(result).toMatchObject({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				interrupted: true,
			})
			expect(calls().filter((call) => call.name === 'scroll')).toHaveLength(2)
			await adapter.dispose()
		},
	)

	it('sends no further part of a display scroll the driver calls partial', async () => {
		const { adapter, calls } = driver(() => toolResult({ effect: 'partial' }))
		const result = await adapter.execute({
			type: 'scroll',
			at: { x: 1, y: 1 },
			direction: 'down',
			amount: 150,
		})
		expect(result).toMatchObject({ interrupted: true })
		expect(calls().filter((call) => call.name === 'scroll')).toHaveLength(1)
		await adapter.dispose()
	})

	it('retries a control click in the foreground when the driver says the window cannot take background input', async () => {
		const { adapter, calls, monitor } = driver((call) =>
			call.arguments.delivery_mode === 'foreground'
				? toolResult({ effect: 'unverifiable' })
				: refusal('background_unavailable', 'needs real focus'),
		)
		const snapshot = await adapter.uiSnapshot('0x111')
		const ref = snapshot.root.children?.[0]?.ref ?? snapshot.root.ref
		if (!ref) throw new Error('no ref')
		const result = await adapter.uiAct(ref, 'invoke')
		expect(result).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
		})
		expect(result.detail ?? '').not.toMatch(/used the screen/)
		expect(monitor.calls).toContain('begin')
		expect(
			calls()
				.filter((call) => call.name === 'click')
				.at(-1)?.arguments,
		).toMatchObject({
			element_token: 'e0',
			delivery_mode: 'foreground',
		})
		await adapter.dispose()
	})

	describe('when the person is working in the window', () => {
		const typing = () => {
			const monitor = new FakeMonitor()
			monitor.state_ = () => ({
				...baseState,
				userIdleMs: 100,
				foreground: { hwnd: '0x111', pid: 42, exe: 'editor.exe', elevated: false },
			})
			return monitor
		}

		it('does not post a click into it, says nothing was sent, and does not repeat it on the screen', async () => {
			const { adapter, calls, monitor } = driver(() => toolResult({ effect: 'unverifiable' }), {
				monitor: typing(),
			})
			const shot = await adapter.captureWindow('0x111')
			const result = await adapter.executeWindow(shot.captureId, CLICK)
			expect(result).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
			expect(result?.detail).toMatch(/^Not sent: the user is using editor/)
			expect(calls().filter((call) => call.name === 'click')).toHaveLength(0)
			expect(monitor.calls).not.toContain('begin')
			await adapter.dispose()
		})

		it('does not press a control in it, and says so', async () => {
			const { adapter, calls } = driver(() => toolResult({ effect: 'unverifiable' }), {
				monitor: typing(),
			})
			const snapshot = await adapter.uiSnapshot('0x111')
			const ref = snapshot.root.children?.[0]?.ref ?? snapshot.root.ref
			if (!ref) throw new Error('no ref')
			const result = await adapter.uiAct(ref, 'invoke')
			expect(result).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
			expect(result.detail).toMatch(/Not sent: the user is using/)
			expect(calls().filter((call) => call.name === 'click')).toHaveLength(0)
			await adapter.dispose()
		})

		it('presses at once when the person is working in another window', async () => {
			const monitor = new FakeMonitor()
			monitor.state_ = () => ({ ...baseState, userIdleMs: 100 })
			const { adapter, calls } = driver(() => toolResult({ effect: 'unverifiable' }), { monitor })
			const snapshot = await adapter.uiSnapshot('0x111')
			const ref = snapshot.root.children?.[0]?.ref ?? snapshot.root.ref
			if (!ref) throw new Error('no ref')
			await adapter.uiAct(ref, 'invoke')
			expect(calls().filter((call) => call.name === 'click')).toHaveLength(1)
			await adapter.dispose()
		})
	})
})
