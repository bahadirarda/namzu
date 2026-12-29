import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from './command-palette.js'
import { installMemoryPage } from './memory-page.test-support.js'

vi.mock('./command-palette.css', () => ({}))

describe('a closed search box', () => {
	let body: ReturnType<typeof installMemoryPage>
	beforeEach(() => {
		body = installMemoryPage()
	})
	afterEach(() => vi.unstubAllGlobals())

	it('never asks for its rows, however often the window is drawn', () => {
		const items = vi.fn(() => [])
		const root = createRoot(body as unknown as Element)
		for (let draw = 0; draw < 5; draw++)
			act(() =>
				flushSync(() =>
					root.render(
						createElement(CommandPalette, { open: false, onOpenChange: () => {}, items }),
					),
				),
			)
		expect(items).not.toHaveBeenCalled()
		act(() => flushSync(() => root.unmount()))
	})
})
