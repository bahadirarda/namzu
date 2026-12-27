import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PaneMenuState } from '../shared/pane-menu.js'
import { usePaneMenuState } from './pane-menu-state.js'

// The hook draws nothing: only what it tells the menu is read.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	childNodes: MemoryNode[] = []
	nodeType = 1
	nodeName = 'DIV'
	tagName = 'DIV'
	constructor(readonly ownerDocument: unknown) {}
	get firstChild() {
		return null
	}
	addEventListener() {}
	removeEventListener() {}
}

beforeEach(() => {
	const view = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('HTMLElement', class {})
	vi.stubGlobal('document', {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
	})
})
afterEach(() => vi.unstubAllGlobals())

it('speaks for the focused pane only, on a change, and again when it gets the focus back', async () => {
	const setPaneMenuState = vi.fn(async (_state: PaneMenuState) => {})
	const api = { setPaneMenuState }
	let behind = false
	function Probe(props: { focused: boolean; state: PaneMenuState }) {
		usePaneMenuState(api, props.focused, props.state, (kind) => behind && kind === 'files')
		return null
	}
	const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
	const draw = (focused: boolean, state: PaneMenuState) =>
		act(() => flushSync(() => root.render(createElement(Probe, { focused, state }))))
	const open = { files: true, terminal: false }
	await draw(false, open)
	expect(setPaneMenuState).not.toHaveBeenCalled()
	await draw(true, open)
	await draw(true, { ...open })
	expect(setPaneMenuState.mock.calls).toEqual([[open]])
	// A panel that is open but not on screen reads as one to show.
	behind = true
	await draw(true, open)
	expect(setPaneMenuState).toHaveBeenLastCalledWith({ files: false, terminal: false })
	// Another pane spoke meanwhile.
	await draw(false, open)
	await draw(true, open)
	expect(setPaneMenuState).toHaveBeenCalledTimes(3)
	await act(() => flushSync(() => root.unmount()))
})
