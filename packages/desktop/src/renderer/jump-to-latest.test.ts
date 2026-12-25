import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { JumpToLatest, boxesMeet } from './jump-to-latest.js'

const draw = (shown: boolean, working: boolean) =>
	renderToStaticMarkup(createElement(JumpToLatest, { shown, working, onJump: () => {} }))

describe('the way back to the newest words', () => {
	it('is drawn only while the reader is away from the end', () => {
		expect(draw(false, true)).toBe('')
		expect(draw(true, false)).toContain('aria-label="Jump to latest messages"')
	})

	it('holds the working mark while the reply is worked on', () => {
		expect(draw(true, true)).toContain('working-mark')
		expect(draw(true, true)).toContain('data-working')
		expect(draw(true, false)).not.toContain('working-mark')
	})

	it('knows when it stands over the focused element', () => {
		const button = { left: 0, top: 0, right: 36, bottom: 36 }
		expect(boxesMeet(button, { left: 30, top: 30, right: 80, bottom: 60 })).toBe(true)
		expect(boxesMeet(button, { left: 36, top: 0, right: 80, bottom: 36 })).toBe(false)
	})
})
