import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { ignoreHeldKey } from './approval-gate.js'
import { ComposerApproval } from './composer-approval.js'
import { MemoryNode, all, installMemoryPage, reactProps } from './memory-page.test-support.js'

const press = (key: string, repeat: boolean, onButton = true) => ({
	key,
	repeat,
	target: { closest: () => (onButton ? {} : null) },
	preventDefault: vi.fn(),
	stopPropagation: vi.fn(),
})

let body: ReturnType<typeof installMemoryPage>
beforeEach(() => {
	body = installMemoryPage()
	// The card looks for where the keyboard is when it arrives.
	Object.assign(MemoryNode.prototype, {
		contains: () => false,
		closest: () => null,
		querySelector: () => null,
	})
	vi.stubGlobal('navigator', { platform: 'MacIntel' })
	// What the card asks of the page to size its command.
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		},
	)
	vi.stubGlobal('HTMLTextAreaElement', class {})
	vi.stubGlobal('HTMLInputElement', class {})
})
afterEach(() => vi.unstubAllGlobals())

it('takes the repeats of a held Enter or space, and nothing else', () => {
	for (const key of ['Enter', ' ']) {
		const held = press(key, true)
		ignoreHeldKey(held)
		expect(held.preventDefault).toHaveBeenCalled()
		expect(held.stopPropagation).toHaveBeenCalled()
	}
	for (const free of [press('Enter', false), press('Escape', true), press(' ', true, false)]) {
		ignoreHeldKey(free)
		expect(free.preventDefault).not.toHaveBeenCalled()
	}
})

it('puts that in front of the approval card', async () => {
	const permission: PermissionView = {
		id: 'r1',
		sessionId: 's',
		projectId: 'p',
		calls: [{ id: 'c1', name: 'bash', input: { command: 'ls' }, isDestructive: false }],
	}
	const root = createRoot(body as unknown as Element)
	await act(async () =>
		root.render(createElement(ComposerApproval, { permission, count: 1, onRespond: () => true })),
	)
	const card = all(body).find((node) => node.tagName === 'SECTION')
	const held = press('Enter', true)
	reactProps(card as NonNullable<typeof card>).onKeyDownCapture?.(held)
	expect(held.preventDefault).toHaveBeenCalled()
	await act(async () => root.unmount())
})
