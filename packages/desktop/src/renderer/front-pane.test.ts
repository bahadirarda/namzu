import { describe, expect, it } from 'vitest'
import { frontPane } from './front-pane.js'

/** A panel as `frontPane` reads it: what it holds, its name and whether it is drawn. */
function panel(name: string, options: { holds?: unknown; drawn?: boolean } = {}) {
	return {
		dataset: { pane: name },
		contains: (node: unknown) => node !== null && node === options.holds,
		checkVisibility: () => options.drawn !== false,
	}
}
function host(
	tiles: ReturnType<typeof panel>[],
	details?: ReturnType<typeof panel>,
	front?: string,
) {
	return {
		dataset: { paneFront: front },
		querySelector: () => details ?? null,
		querySelectorAll: () => tiles,
	} as unknown as HTMLElement
}
const focus = {} as Element

describe('the panel Close pane closes', () => {
	it('is the one holding the keyboard, the details panel included', () => {
		const tiles = [panel('terminal', { holds: focus }), panel('files')]
		expect(frontPane(host(tiles), focus)).toBe('terminal')
		expect(frontPane(host([panel('files')], panel('session', { holds: focus })), focus)).toBe(
			'session',
		)
	})

	it('else the one in front of a narrow window, else the last opened, else the details', () => {
		const tiles = [panel('terminal'), panel('browser'), panel('files')]
		expect(frontPane(host(tiles, undefined, 'browser'), null)).toBe('browser')
		expect(frontPane(host(tiles), null)).toBe('files')
		expect(frontPane(host([], panel('session')), null)).toBe('session')
	})

	it('is none that is not on screen', () => {
		expect(frontPane(host([panel('files'), panel('terminal', { drawn: false })]), null)).toBe(
			'files',
		)
		expect(frontPane(host([], panel('session', { drawn: false })), null)).toBeUndefined()
	})
})
