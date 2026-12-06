/**
 * The pinned driver's result shapes (recorded fixtures for 0.38.0 and 0.73.1), the driver's
 * own effect and escalation as input to the toggle and select judges, the refusal of a driver
 * that is too old, and a click that would land on a monitor the screenshot did not show.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
	CuaDriverAdapter,
	actResult,
	inputDelivery,
	judgeSelect,
	judgeToggle,
	toWindowInfos,
} from '../adapters/cua-driver/adapter.js'
import type { McpToolResult } from '../adapters/cua-driver/client.js'
import { CUA_DRIVER_MIN_VERSION, CUA_DRIVER_RELEASE } from '../adapters/cua-driver/provision.js'
import { driverSignal, escalationAdvice } from '../adapters/cua-driver/signal.js'
import {
	CuaDriverTooOldError,
	assertDriverVersion,
	compareDriverVersions,
} from '../adapters/cua-driver/version.js'
import {
	type FakeServerScript,
	type ToolCall,
	fakeSpawner,
	pngHeader,
	toolResult,
} from './fake-mcp-process.js'

function fixture(version: string, name: string): Record<string, unknown> {
	const url = new URL(`./fixtures/cua-driver/${version}/${name}.json`, import.meta.url)
	return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>
}

const answer = (facts: Record<string, unknown>): McpToolResult => ({
	content: [],
	structuredContent: facts,
})

const control = {
	role: 'CheckBox',
	name: 'n',
	value: undefined,
	selected: false,
	actions: [] as never[],
	path: [] as number[],
}

describe('the pin', () => {
	it('is the version the minimum is below, and the minimum is the multi-monitor fix', () => {
		expect(CUA_DRIVER_RELEASE.version).toBe('0.73.1')
		expect(CUA_DRIVER_MIN_VERSION).toBe('0.71.0')
		expect(
			compareDriverVersions(CUA_DRIVER_RELEASE.version, CUA_DRIVER_MIN_VERSION),
		).toBeGreaterThan(0)
	})
})

describe.each(['0.38.0', '0.73.1'])('recorded shapes of cua-driver %s', (version) => {
	it('a click that could not be confirmed is sent, not confirmed', () => {
		expect(inputDelivery(answer(fixture(version, 'click-unverifiable')))).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(actResult(answer(fixture(version, 'click-unverifiable'))).ok).toBe(true)
	})

	it('a window on a monitor left of the primary keeps its negative origin', () => {
		const windows = toWindowInfos(fixture(version, 'list-windows').windows)
		const left = windows.find((w) => w.title.startsWith('left.txt'))
		expect(left?.bounds).toEqual({ x: -1800, y: 120, width: 900, height: 700 })
		expect(left?.id).toBe('0x20000')
	})

	it('the display capture is the primary display, in physical pixels at 150 percent', async () => {
		const state = fixture(version, 'desktop-state')
		const { adapter } = driver(state)
		const result = await adapter.execute({ type: 'screenshot' })
		expect(result).toMatchObject({
			type: 'screenshot',
			result: {
				width: 2560,
				height: 1440,
				display: { id: 'primary', x: 0, y: 0, scaleFactor: 1.5, primary: true },
			},
		})
		await adapter.dispose()
	})
})

describe('the driver verdict', () => {
	it('reads both escalation spellings', () => {
		expect(driverSignal(fixture('0.73.1', 'click-escalation-foreground')).escalation).toBe(
			'foreground',
		)
		expect(driverSignal(fixture('0.73.1', 'action-pixel-escalation')).escalation).toBe('pixel')
		expect(driverSignal({ escalation: { recommended: 'px' } }).escalation).toBe('pixel')
		expect(driverSignal({ escalation: 'nonsense', effect: 'bogus' })).toEqual({ evidence: [] })
		expect(driverSignal(fixture('0.73.1', 'set-value-confirmed'))).toMatchObject({
			effect: 'confirmed',
			evidence: ['value_readback'],
		})
	})

	it('a confirmed effect stands in for a control that cannot be read back', () => {
		const signal = driverSignal(fixture('0.73.1', 'set-value-confirmed'))
		expect(judgeToggle(control, undefined, signal)).toMatchObject({
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
		})
		expect(judgeSelect(control, undefined, signal).delivery).toBe('delivered_verified')
		expect(judgeToggle(control, undefined).delivery).toBe('delivered_unverified')
	})

	it('a confirmed effect with only a window change does not verify a toggle', () => {
		const signal = driverSignal({ effect: 'confirmed', evidence: [{ kind: 'window_change' }] })
		const before = control
		expect(judgeToggle(before, undefined, signal).delivery).toBe('delivered_unverified')
		expect(judgeSelect(before, undefined, signal).delivery).toBe('delivered_unverified')
	})

	it('a confirmed effect does not override a control that reads the same', () => {
		const signal = driverSignal({ effect: 'confirmed' })
		const result = judgeToggle(control, { ...control }, signal)
		expect(result.delivery).toBe('delivered_unverified')
		expect(result.detail).toMatch(/driver confirmed/)
	})

	it('a read-back that flipped stays verified whatever the driver said', () => {
		expect(
			judgeToggle(control, { ...control, selected: true }, driverSignal({ effect: 'partial' })),
		).toMatchObject({ delivery: 'delivered_verified' })
	})

	it('partial delivery and the recommended next step are said in words', () => {
		const signal = driverSignal(fixture('0.73.1', 'action-partial'))
		const toggled = judgeToggle(control, { ...control }, signal)
		expect(toggled.detail).toMatch(/only part of the input was delivered/)
		expect(toggled.detail).toMatch(/delivery_mode:"foreground"/)
		const picked = judgeSelect(
			control,
			undefined,
			driverSignal(fixture('0.73.1', 'action-pixel-escalation')),
		)
		expect(picked.delivery).toBe('delivered_unverified')
		expect(picked.detail).toMatch(/pixels/)
		expect(escalationAdvice(undefined)).toBeUndefined()
		expect(escalationAdvice({ evidence: [], escalation: 'session' })).toBeUndefined()
	})
})

describe('a driver that is too old', () => {
	it('compares versions by number, not by text', () => {
		expect(compareDriverVersions('0.9.0', '0.71.0')).toBeLessThan(0)
		expect(compareDriverVersions('v0.71.0-rc.1', '0.71.0')).toBe(0)
		expect(compareDriverVersions('latest', '0.71.0')).toBeUndefined()
	})

	it('is refused with a plain message; silence and unreadable versions are let through', () => {
		expect(() => assertDriverVersion('0.70.7')).toThrow(CuaDriverTooOldError)
		expect(() => assertDriverVersion('0.70.7')).toThrow(/older than 0\.71\.0.*wrong monitor/)
		expect(() => assertDriverVersion('0.71.0')).not.toThrow()
		expect(() => assertDriverVersion(undefined)).not.toThrow()
		expect(() => assertDriverVersion('dev')).not.toThrow()
	})

	it('the adapter does not start one and sends nothing to it', async () => {
		const { adapter, calls } = driver(fixture('0.73.1', 'desktop-state'), '0.70.7')
		await expect(adapter.execute({ type: 'screenshot' })).rejects.toThrow(/older than 0\.71\.0/)
		expect(calls().filter((c) => c.name !== 'set_agent_cursor_enabled')).toEqual([])
		await adapter.dispose()
	})

	it('the adapter starts the minimum version', async () => {
		const { adapter } = driver(fixture('0.73.1', 'desktop-state'), CUA_DRIVER_MIN_VERSION)
		await expect(adapter.execute({ type: 'screenshot' })).resolves.toMatchObject({
			type: 'screenshot',
		})
		await adapter.dispose()
	})
})

describe('a point on a monitor the screenshot did not show', () => {
	it('is not sent, and says why; a point on the shown display is sent', async () => {
		const { adapter, calls } = driver(fixture('0.73.1', 'desktop-state'))
		await adapter.execute({ type: 'screenshot' })
		const miss = await adapter.execute({
			type: 'mouse_click',
			at: { x: -900, y: 300 },
			button: 'left',
		})
		expect(miss).toMatchObject({ type: 'ok', delivery: 'not_delivered', retrySafety: 'safe' })
		expect((miss as { detail?: string }).detail).toMatch(/outside the 2560x1440 display/)
		const beyond = await adapter.execute({ type: 'mouse_move', to: { x: 2560, y: 10 } })
		expect(beyond).toMatchObject({ delivery: 'not_delivered' })
		expect(calls().filter((c) => c.name === 'click' || c.name === 'move_cursor')).toEqual([])
		await adapter.execute({ type: 'mouse_click', at: { x: 100, y: 300 }, button: 'left' })
		expect(calls().filter((c) => c.name === 'click')).toHaveLength(1)
		await adapter.dispose()
	})
})

/** A driver stand-in that reports a version and answers the display capture with a recorded state. */
function driver(state: Record<string, unknown>, version = '0.73.1') {
	const script: FakeServerScript = {
		initialize: () => ({
			result: {
				protocolVersion: '2025-06-18',
				capabilities: { tools: {} },
				serverInfo: { name: 'cua-driver', version },
			},
		}),
		tool: (call: ToolCall) => {
			if (call.name === 'get_desktop_state')
				return {
					result: {
						content: [
							{
								type: 'image',
								data: pngHeader(
									Number(state.screenshot_width),
									Number(state.screenshot_height),
								).toString('base64'),
								mimeType: 'image/png',
							},
						],
						structuredContent: state,
					},
				}
			return toolResult({ effect: 'unverifiable', path: 'global_input' })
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
	})
	return { adapter, calls: () => spawner.processes.flatMap((p) => p.toolCalls) }
}
