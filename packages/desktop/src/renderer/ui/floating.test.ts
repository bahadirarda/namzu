import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { FLOATING_BAND_HEIGHT, FLOATING_PADDING, floatingPadding } from './floating.js'

const here = join(__dirname, '..')

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name)
		if (statSync(path).isDirectory()) return sources(path)
		return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : []
	})
}

describe('floating content keeps out of the window controls band', () => {
	it('is as high as the header band', () => {
		const css = readFileSync(join(here, 'theme.css'), 'utf8')
		expect(FLOATING_BAND_HEIGHT).toBe(Number(/--frame-header-height:\s*(\d+)px/.exec(css)?.[1]))
	})

	it('puts the band on top and the inset on the other edges', () => {
		expect(FLOATING_PADDING).toEqual({ top: 36, right: 5, bottom: 5, left: 5 })
		expect(floatingPadding(8)).toEqual({ top: 36, right: 8, bottom: 8, left: 8 })
	})

	it('is on every positioner', () => {
		const missing: string[] = []
		for (const file of sources(here)) {
			const text = readFileSync(file, 'utf8')
			for (const m of text.matchAll(/<\w+\.Positioner\b[^>]*?(?:\{[^}]*\}[^>]*?)*>/gs)) {
				if (!/collisionPadding=/.test(m[0])) missing.push(`${file}: ${m[0].slice(0, 60)}`)
			}
		}
		expect(missing).toEqual([])
	})
})
