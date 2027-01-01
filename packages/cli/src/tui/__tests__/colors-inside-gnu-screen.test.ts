/**
 * GNU screen keeps the `COLORTERM=truecolor` of the terminal around it and reads a 24-bit colour as
 * other codes (a background of `48;2;34;92;43` came out as yellow with bright green words), so Namzu
 * draws 256 colours there.
 */

import { describe, expect, it } from 'vitest'

import { applyNoColor } from '../../no-color-env.js'
import { colorLevel } from '../../workspaces/palette.js'
import { limitRendererColors } from '../screen-colors.js'
import { SPINNER_TIPS, pickTip } from '../spinner-tips.js'
import { diffColors, drawsTint, reportsTruecolor, rowTints, theme } from '../theme.js'
import { EMPTY_TIP_HISTORY } from '../tip-history.js'

const outside: NodeJS.ProcessEnv = { TERM: 'xterm-256color', COLORTERM: 'truecolor' }
const inside: NodeJS.ProcessEnv = {
	TERM: 'screen.xterm-256color',
	COLORTERM: 'truecolor',
	STY: '4711.ttys001.host',
}

/** The level the renderer's library is left at, from the 24-bit one it finds by itself. */
function renderedAt(env: NodeJS.ProcessEnv, found = 3): number {
	const renderer = { level: found }
	limitRendererColors(env, renderer)
	return renderer.level
}

describe('inside GNU screen', () => {
	it('draws 256 colours and the 256-colour tint', () => {
		expect(reportsTruecolor(inside)).toBe(false)
		expect(drawsTint(inside)).toBe(true)
		expect(rowTints(inside)).toEqual({ user: 'ansi256(235)', queued: 'ansi256(236)' })
		expect(diffColors(inside)).toEqual(theme.diff.basic)
		expect(colorLevel(inside)).toBe('256')
		expect(renderedAt(inside)).toBe(2)
	})

	it('does so also where screen names itself plainly and the outer terminal was known by name', () => {
		const env = { TERM: 'screen', TERM_PROGRAM: 'iTerm.app', STY: '1.a.b' }
		expect(rowTints(env)?.user).toBe('ansi256(235)')
		expect(colorLevel(env)).toBe('256')
		expect(renderedAt(env)).toBe(2)
	})

	it('raises nothing where nothing claimed 24 bits', () => {
		const env = { TERM: 'screen', STY: '1.a.b' }
		expect(drawsTint(env)).toBe(false)
		expect(colorLevel(env)).toBe('16')
		expect(renderedAt(env, 1)).toBe(1)
	})

	it('keeps 24 bits that the person forces', () => {
		const env = { ...inside, FORCE_COLOR: '3' }
		expect(reportsTruecolor(env)).toBe(true)
		expect(rowTints(env)).toEqual(theme.tint)
		expect(renderedAt(env)).toBe(3)
	})

	// Asking for colour, or for 256 of them, is not asking for the 24 bits screen garbles.
	it.each(['', '2', 'true'])('stays at 256 colours under FORCE_COLOR="%s"', (forced) => {
		const env = { ...inside, FORCE_COLOR: forced }
		expect(reportsTruecolor(env)).toBe(false)
		expect(rowTints(env)?.user).toBe('ansi256(235)')
		expect(colorLevel(env)).toBe('256')
		expect(renderedAt(env)).toBe(2)
	})

	it('still draws no colour under NO_COLOR', () => {
		const env: NodeJS.ProcessEnv = { ...inside, NO_COLOR: '1' }
		applyNoColor(env)
		expect(drawsTint(env)).toBe(false)
		expect(rowTints(env)).toBeNull()
		expect(colorLevel(env)).toBe('none')
		expect(renderedAt(env, 0)).toBe(0)
	})

	it('is not told to set COLORTERM, which would change nothing there', () => {
		const tip = SPINNER_TIPS.filter((each) => each.id === 'truecolor')
		const pick = (env: NodeJS.ProcessEnv) =>
			pickTip(
				tip,
				{
					launch: 20,
					used: () => 0,
					env,
					statusLineSet: false,
					notificationsSet: false,
					lastTurnToolCalls: 0,
				},
				EMPTY_TIP_HISTORY,
			)
		expect(pick({ TERM: 'xterm-256color' })?.id).toBe('truecolor')
		expect(pick({ TERM: 'screen', STY: '1.a.b' })).toBeUndefined()
	})
})

describe('tmux, which may also call itself screen', () => {
	it('is drawn for as before', () => {
		const env = {
			TERM: 'screen-256color',
			TMUX: '/tmp/tmux-501/default,1,0',
			COLORTERM: 'truecolor',
		}
		expect(reportsTruecolor(env)).toBe(true)
		expect(rowTints(env)).toEqual(theme.tint)
		expect(colorLevel(env)).toBe('truecolor')
		expect(renderedAt(env)).toBe(3)
	})

	it('and so is a terminal outside either', () => {
		expect(reportsTruecolor(outside)).toBe(true)
		expect(renderedAt(outside)).toBe(3)
	})
})
