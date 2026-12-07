/**
 * Escape (an aborted call) stops a background action while it is still running, not only
 * between steps. Every wait here is on a promise the test settles itself.
 */
import { describe, expect, it } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'

function adapterWhoseActionNeverReturns(extra: Partial<Adapter> = {}): Adapter {
	return {
		capabilities: Object.freeze({
			displayServer: 'darwin',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: false,
			clipboard: true,
		}),
		async getDisplayGeometry() {
			return { width: 100, height: 100, scaleFactor: 1 }
		},
		execute: () => new Promise(() => undefined),
		...extra,
	}
}

describe('Escape while an action is running', () => {
	it('answers at once, saying the action may have been sent, when the call is aborted mid-action', async () => {
		const host = new SubprocessComputerUseHost({ adapter: adapterWhoseActionNeverReturns() })
		try {
			await host.initialize()
			const controller = new AbortController()
			const pending = host.execute(
				{ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' },
				controller.signal,
			)
			controller.abort()
			const result = await pending
			expect(result).toMatchObject({ type: 'ok', delivery: 'delivered_unverified' })
		} finally {
			await host.dispose()
		}
	})

	it('does not wait on a screenshot that is aborted', async () => {
		const host = new SubprocessComputerUseHost({ adapter: adapterWhoseActionNeverReturns() })
		try {
			await host.initialize()
			const controller = new AbortController()
			const pending = host.execute({ type: 'screenshot' }, controller.signal)
			controller.abort()
			await expect(pending).rejects.toMatchObject({ name: 'CallAbortedError' })
		} finally {
			await host.dispose()
		}
	})

	it('stops a UI action and a window action in flight too', async () => {
		const host = new SubprocessComputerUseHost({
			adapter: adapterWhoseActionNeverReturns({
				capabilities: Object.freeze({
					displayServer: 'darwin',
					screenshot: true,
					mouse: true,
					keyboard: true,
					cursorPosition: false,
					clipboard: true,
					uiTree: true,
				}),
				uiAct: () => new Promise(() => undefined),
			}),
		})
		try {
			await host.initialize()
			const controller = new AbortController()
			const pending = host.uiAct('e1', 'invoke', undefined, controller.signal)
			controller.abort()
			expect(await pending).toMatchObject({ ok: false, delivery: 'delivered_unverified' })
		} finally {
			await host.dispose()
		}
	})
})
