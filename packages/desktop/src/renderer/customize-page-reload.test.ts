import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useReloadWhenWorkEnds } from './customize-page.js'

/** When the open Plugins page reads its list again, so a line about work that has ended goes. */

const unmount: (() => void)[] = []
afterEach(() => {
	for (const end of unmount.splice(0)) end()
	vi.unstubAllGlobals()
})

interface Work {
	working?: boolean
	jobs?: number
	disabled?: boolean
}

/** Draws nothing but the page's own watch over the work, and counts its reads. */
function page() {
	// Nothing is drawn, so React only needs somewhere to stand.
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: { HTMLIFrameElement: class {} },
		addEventListener() {},
	}
	const container = {
		nodeType: 1,
		nodeName: 'DIV',
		tagName: 'DIV',
		ownerDocument: document,
		addEventListener() {},
		removeEventListener() {},
		textContent: '',
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', document.defaultView)
	vi.stubGlobal('document', document)
	const root = createRoot(container as unknown as HTMLElement)
	unmount.push(() => act(() => flushSync(() => root.unmount())))
	const reload = vi.fn()
	function Watch({ working, jobs, disabled }: Work) {
		useReloadWhenWorkEnds(working, jobs, disabled, reload)
		return null
	}
	return {
		/** Draws the page as the work now stands and answers how often it has read since it opened. */
		now(work: Work): number {
			act(() => flushSync(() => root.render(createElement(Watch, work))))
			return reload.mock.calls.length
		},
	}
}

describe('the Plugins page reading its list again', () => {
	it('reads once when the reply ends, not when it starts', () => {
		const open = page()
		expect(open.now({ working: false })).toBe(0)
		expect(open.now({ working: true })).toBe(0)
		expect(open.now({ working: false })).toBe(1)
		expect(open.now({ working: false })).toBe(1)
	})

	it('reads when the last background job ends, not while some still run', () => {
		const open = page()
		expect(open.now({ jobs: 2 })).toBe(0)
		expect(open.now({ jobs: 1 })).toBe(0)
		expect(open.now({ jobs: 0 })).toBe(1)
		expect(open.now({ jobs: 0 })).toBe(1)
	})

	it('still reads when the count was not known for a while', () => {
		const open = page()
		open.now({ jobs: 1 })
		expect(open.now({})).toBe(0)
		expect(open.now({ jobs: 0 })).toBe(1)
	})

	it('does not read for a project it cannot work in', () => {
		const open = page()
		open.now({ working: true, jobs: 1, disabled: true })
		expect(open.now({ working: false, jobs: 0, disabled: true })).toBe(0)
	})
})
