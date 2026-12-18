import type { WindowScreenshotResult } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'
import { makeLadder } from './foreground-fakes.js'

function makeHost(enabled = true, extra = {}) {
	let focused = true
	let title = 'Document'
	const frame = (captureId: string, id = '7'): WindowScreenshotResult => ({
		data: Buffer.from(captureId),
		mimeType: 'image/png',
		width: 10,
		height: 10,
		captureId,
		window: {
			id,
			pid: 42,
			title,
			app: 'Editor',
			bounds: { x: 0, y: 0, width: 10, height: 10 },
			minimized: false,
			focused,
		},
	})
	const publish = vi.fn(() => frame('sample'))
	const sample = vi.fn(async () => (focused ? publish : undefined))
	const capture = vi.fn(async (id: string) => frame('raw', id))
	const adapter: Adapter = {
		capabilities: {
			displayServer: 'darwin',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
		},
		getDisplayGeometry: async () => ({ width: 10, height: 10, scaleFactor: 1 }),
		execute: async () => ({ type: 'ok' }),
		captureWindow: capture,
		isFocusedWindow: async (window) => focused && title === window.title,
		sampleFocusedWindow: sample,
	}
	const host = new SubprocessComputerUseHost({
		adapter,
		continuousWindowCapture: enabled,
		...extra,
	})
	return {
		host,
		capture,
		sample,
		publish,
		unfocus: () => {
			focused = false
		},
		changeTitle: () => {
			title = 'Different document'
		},
	}
}

describe('macOS latest-frame sampling', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('only samples after explicit capture in a turn and publishes a token when requested', async () => {
		const { host, sample, publish, capture } = makeHost()
		await host.captureWindow('7')
		await vi.advanceTimersByTimeAsync(1_000)
		expect(sample).not.toHaveBeenCalled()
		host.beginTurn('one')
		await host.captureWindow('7')
		const after = Date.now()
		await vi.advanceTimersByTimeAsync(1_500)
		expect(sample).toHaveBeenCalledTimes(2)
		expect(publish).not.toHaveBeenCalled()
		await expect(host.freshWindowFrame('7', after)).resolves.toMatchObject({ captureId: 'sample' })
		await expect(host.freshWindowFrame('7', Date.now())).resolves.toMatchObject({
			captureId: 'raw',
		})
		expect(capture).toHaveBeenCalledTimes(3)
		await host.endTurn()
		await vi.advanceTimersByTimeAsync(2_000)
		expect(sample).toHaveBeenCalledTimes(2)
	})

	it('reserves an explicit click frame without disabling later background samples', async () => {
		let reserved = false
		const { host, sample, capture } = makeHost(true, { reserveWindowCapture: () => reserved })
		host.beginTurn('one')
		await host.captureWindow('7')
		reserved = true
		await host.captureWindow('7')
		await vi.advanceTimersByTimeAsync(1500)
		expect(sample).not.toHaveBeenCalled()
		await expect(host.freshWindowFrame('7', Date.now())).resolves.toMatchObject({
			captureId: 'raw',
		})
		expect(capture).toHaveBeenCalledTimes(3)
		reserved = false
		await host.captureWindow('7')
		await vi.advanceTimersByTimeAsync(750)
		expect(sample).toHaveBeenCalledTimes(1)
		await host.endTurn()
	})

	it('drops a cached frame and stops when the sampled window loses focus', async () => {
		const { host, sample, publish, unfocus } = makeHost()
		host.beginTurn('one')
		await host.captureWindow('7')
		const after = Date.now()
		await vi.advanceTimersByTimeAsync(750)
		unfocus()
		await expect(host.freshWindowFrame('7', after)).resolves.toMatchObject({ captureId: 'raw' })
		expect(publish).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(2_000)
		expect(sample).toHaveBeenCalledTimes(1)
	})

	it('discards a late sample after abort, even if the adapter cannot cancel it', async () => {
		const { host, sample, publish } = makeHost()
		let finish!: (result: typeof publish) => void
		sample.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve
				}),
		)
		const controller = new AbortController()
		host.beginTurn('one')
		await host.captureWindow('7', controller.signal)
		const after = Date.now()
		await vi.advanceTimersByTimeAsync(750)
		controller.abort()
		finish(publish)
		await vi.advanceTimersByTimeAsync(2_000)
		expect(sample).toHaveBeenCalledTimes(1)
		await expect(host.freshWindowFrame('7', after)).resolves.toMatchObject({ captureId: 'raw' })
		expect(publish).not.toHaveBeenCalled()
	})

	it('rejects a fresh read when the captured window changed documents', async () => {
		const { host, publish, changeTitle } = makeHost()
		host.beginTurn('one')
		await host.captureWindow('7')
		const after = Date.now()
		await vi.advanceTimersByTimeAsync(750)
		changeTitle()
		await expect(host.freshWindowFrame('7', after)).rejects.toThrow('captured window changed')
		expect(publish).not.toHaveBeenCalled()
	})

	it('latches panel intervention for the current turn and stops sampling', async () => {
		const { ladder } = makeLadder()
		let intervene: (() => void) | undefined
		vi.spyOn(ladder, 'watchIntervention').mockImplementation((notify) => {
			intervene = notify
			return () => {
				intervene = undefined
			}
		})
		const onIntervention = vi.fn()
		const { host, sample, capture } = makeHost(true, { foreground: { ladder }, onIntervention })
		host.beginTurn('one')
		await host.captureWindow('7')
		intervene?.()
		expect(onIntervention).toHaveBeenCalledOnce()
		expect(host.interventionRevision).toBe(1)
		await expect(host.captureWindow('7')).rejects.toThrow('user took control')
		expect(capture).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(1_500)
		expect(sample).not.toHaveBeenCalled()
		await host.endTurn()
		host.beginTurn('two')
		await expect(host.captureWindow('7')).resolves.toMatchObject({ captureId: 'raw' })
		await host.endTurn()
	})

	it('leaves single capture as the default', async () => {
		const { host, sample } = makeHost(false)
		host.beginTurn('one')
		await host.captureWindow('7')
		await vi.advanceTimersByTimeAsync(3_000)
		expect(sample).not.toHaveBeenCalled()
	})
})
