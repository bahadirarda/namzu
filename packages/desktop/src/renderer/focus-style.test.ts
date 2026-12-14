import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = new URL('.', import.meta.url).pathname

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name)
		return statSync(path).isDirectory() ? walk(path) : [path]
	})
}

const sources = walk(root).filter((p) => /\.(css|tsx)$/.test(p))
const css = sources.filter((p) => p.endsWith('.css'))
const tsx = sources.filter((p) => p.endsWith('.tsx'))

/** Selectors that mark a focused, selected or highlighted state. */
const STATE = /:focus|data-selected|aria-selected|data-highlighted|data-focus|:checked|data-active/

describe('no coloured border for focus or selection', () => {
	it('the theme has no ring or focus-ring token, only a soft tint', () => {
		const theme = readFileSync(join(root, 'theme.css'), 'utf8')
		expect(theme).toMatch(/--focus-tint:/)
		expect(theme).not.toMatch(/--focus-ring/)
		expect(theme).not.toMatch(/--field-focus-border/)
		expect(theme).not.toMatch(/--ring:/)
	})

	it('no rule for a focused or selected state draws an outline, ring shadow or border colour', () => {
		const offenders: string[] = []
		for (const path of css) {
			const text = readFileSync(path, 'utf8')
			for (const rule of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
				const selector = (rule[1] ?? '').split(/;|\*\//).pop() ?? ''
				const body = rule[2] ?? ''
				if (!STATE.test(selector)) continue
				const drawsOutline = [...body.matchAll(/outline(?:-color)?:\s*([^;]+)/g)].some(
					(m) => !/^(none|0|transparent)\b/.test((m[1] ?? '').trim()),
				)
				const drawsRing = /box-shadow:[^;]*(--ring|--focus-ring|--field-focus)/.test(body)
				const drawsBorder = /(^|[\s;])border(-color)?:/.test(body)
				if (drawsOutline || drawsRing || drawsBorder) offenders.push(`${path}: ${selector.trim()}`)
			}
		}
		expect(offenders).toEqual([])
	})

	it('no stylesheet uses a ring token', () => {
		const offenders = css.filter((p) =>
			/var\(--(ring|focus-ring[a-z-]*|field-focus-border)\b/.test(readFileSync(p, 'utf8')),
		)
		expect(offenders).toEqual([])
	})

	it('components draw no ring, outline or focus border through utilities', () => {
		const pattern =
			/(?:focus|focus-visible|focus-within|data-selected|data-highlighted|aria-selected):(?:ring|outline-(?!none|hidden)|border-\[var\(--field-focus-border\)|\[box-shadow:var\(--focus-ring)/
		const offenders = tsx.filter((p) => pattern.test(readFileSync(p, 'utf8')))
		expect(offenders).toEqual([])
	})

	it('the page turns the browser outline off for focus', () => {
		const style = readFileSync(join(root, 'style.css'), 'utf8')
		expect(style).toMatch(/:focus,\s*:focus-visible\s*\{\s*outline: none;/)
	})
})
