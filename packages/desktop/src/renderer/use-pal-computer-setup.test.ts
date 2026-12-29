import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PalComputerSetupState } from '../shared/pal-computer-setup.js'
import { type MemoryNode, installMemoryPage } from './memory-page.test-support.js'
import { usePalComputerSetup } from './use-pal-computer-setup.js'

/**
 * On Windows the check behind `palComputerSetup` starts eight processes, so a window asks it only
 * once something it shows needs the answer.
 */

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

const ready = { available: true, phase: 'ready' } as PalComputerSetupState

async function hook(answer: () => Promise<PalComputerSetupState>) {
	const asked = vi.fn(answer)
	let publish: ((state: PalComputerSetupState) => void) | undefined
	const api = {
		palComputerSetup: asked,
		onPalComputerSetup: (listener: (state: PalComputerSetupState) => void) => {
			publish = listener
			return () => {
				publish = undefined
			}
		},
	}
	let latest: ReturnType<typeof usePalComputerSetup> | undefined
	function Host() {
		latest = usePalComputerSetup(api)
		return null
	}
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	await act(async () => flushSync(() => root.render(createElement(Host))))
	return {
		asked,
		state: () => latest?.state,
		ask: () => act(async () => latest?.ask()),
		publish: (state: PalComputerSetupState) => act(async () => publish?.(state)),
	}
}

describe('asking what this PC needs for a Pal computer', () => {
	it('asks nothing until something needs the answer, then asks once', async () => {
		const view = await hook(async () => ready)
		expect(view.asked).not.toHaveBeenCalled()
		expect(view.state()).toBeUndefined()
		await view.ask()
		await view.ask()
		expect(view.asked).toHaveBeenCalledTimes(1)
		expect(view.state()).toEqual(ready)
	})

	it('hears what main says by itself without asking', async () => {
		const view = await hook(async () => ready)
		await view.publish(ready)
		expect(view.state()).toEqual(ready)
		expect(view.asked).not.toHaveBeenCalled()
	})

	it('asks again after a check that failed', async () => {
		let fail = true
		const view = await hook(async () => {
			if (fail) throw new Error('no answer')
			return ready
		})
		await view.ask()
		expect(view.state()).toBeUndefined()
		fail = false
		await view.ask()
		expect(view.asked).toHaveBeenCalledTimes(2)
		expect(view.state()).toEqual(ready)
	})
})

it('is asked by the app only when something on screen depends on it', () => {
	// The window as a whole is started by no test here: what asks is held by reading it.
	const app = readFileSync(new URL('./app.tsx', import.meta.url), 'utf8')
	expect(app).toContain(
		'const setupNeeded = Boolean(pal) || palsPage || (palStarts.enabled && newestPalSends.size > 0)',
	)
	expect(app).toContain('if (setupNeeded) askSetup()')
	// And nowhere else but a Start pressed before the answer and the Pal panel once answered.
	const asks = app.match(/\b(?:askSetup|palSetup\.ask|refreshSetup|palSetup\.refresh)\(/gu)
	expect(asks?.sort()).toEqual(['askSetup(', 'palSetup.ask(', 'refreshSetup('])
	expect(app).toContain('if (pal?.id && setupAnswered.current) void refreshSetup()')
	expect(app).not.toMatch(/api\.palComputerSetup\??\.?\(/u)
})
