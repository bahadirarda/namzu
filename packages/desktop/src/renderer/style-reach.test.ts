import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = fileURLToPath(new URL('.', import.meta.url))
const files = (ending: string) =>
	readdirSync(here, { recursive: true, encoding: 'utf8' })
		.filter((name) => name.endsWith(ending))
		.map((name) => ({ name, text: readFileSync(join(here, name), 'utf8') }))

/**
 * One rule of either kind below makes the browser style far more than what arrived: with four of
 * them each turn drawn, and each piece of a running reply, styled every element of the window.
 */
describe('how far a style reaches when something arrives', () => {
	it('names what may stand after a sibling, instead of any element', () => {
		const found = files('.css').flatMap(({ name, text }) =>
			[...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[^{};]*[+~]\s*\*[^{};]*\{/g)].map(
				([rule]) => `${name}: ${rule.trim()}`,
			),
		)
		expect(found).toEqual([])
	})

	it('does not style any child of an element for what stands inside or beside it', () => {
		const found = files('.tsx').flatMap(({ name, text }) =>
			[...text.matchAll(/has-\[[^\s'"`]*:\*+:/g)].map(([rule]) => `${name}: ${rule}`),
		)
		expect(found).toEqual([])
	})
})
