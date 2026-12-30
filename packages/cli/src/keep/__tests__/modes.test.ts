import { describe, expect, it } from 'vitest'

import { ModeTracker } from '../modes.js'
import { Lines } from '../protocol.js'

const fresh = new ModeTracker().restore()

describe('the modes a program switched on', () => {
	it('are each undone, and nothing else is', () => {
		const modes = new ModeTracker()
		modes.feed('\x1b[?2004h\x1b[?1000;1006h\x1b[?25l\x1b[>1u\x1b[>4;2m\x1b=\x1b[5 q\x1b[2;9r')
		const restore = modes.restore()
		for (const undo of [
			'?2004l',
			'?1000l',
			'?1006l',
			'?25h',
			'[<1u',
			'>4;0m',
			'\x1b>',
			'[0 q',
			'[r',
		])
			expect(restore).toContain(undo)
		expect(restore).not.toContain('?1049l')
		expect(modes.restore()).toBe(fresh)
	})

	it('are nothing once the program switched them off itself', () => {
		const modes = new ModeTracker()
		modes.feed('\x1b[?2004h\x1b[?1049h\x1b[>1u\x1b[?25l')
		modes.feed('\x1b[<u\x1b[?1049l\x1b[?2004l\x1b[?25h')
		expect(modes.restore()).toBe(fresh)
	})

	it('are read from a sequence cut in two', () => {
		const modes = new ModeTracker()
		modes.feed('text\x1b[?10')
		modes.feed('49h more')
		expect(modes.onAlternateScreen).toBe(true)
		expect(modes.restore()).toContain('\x1b[?1049l')
	})

	it('leave the alternate screen after its keyboard flags and before the main ones', () => {
		const modes = new ModeTracker()
		modes.feed('\x1b[>1u\x1b[?1049h\x1b[>5u')
		const restore = modes.restore()
		const leave = restore.indexOf('\x1b[?1049l')
		expect(restore.indexOf('\x1b[<1u')).toBeLessThan(leave)
		expect(restore.lastIndexOf('\x1b[<1u')).toBeGreaterThan(leave)
	})

	it('are set up again on a terminal that arrives late', () => {
		const modes = new ModeTracker()
		modes.feed('\x1b[>1u\x1b[?2004h\x1b[?25l')
		const { before, after } = modes.replay()
		expect(before).toBe('\x1b[>1u')
		expect(after).toContain('\x1b[?2004h')
		expect(after).toContain('\x1b[?25l')
	})
})

describe('lines from a socket', () => {
	it('are whole however they arrive, and bounded', () => {
		const lines = new Lines()
		expect(lines.feed('ab')).toEqual([])
		expect(lines.feed('c\nd\ne')).toEqual(['abc', 'd'])
		expect(lines.feed('\n')).toEqual(['e'])
		expect(new Lines().feed('x'.repeat(10), 5)).toBeNull()
		expect(new Lines().feed(`${'x'.repeat(10)}\n`, 5)).toBeNull()
	})
})
