import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** The preload is a sandboxed script that runs on import, so its policy is read out of its source. */
const source = readFileSync(new URL('../src/page-preload.cts', import.meta.url), 'utf8')

describe('the policy of a local page without web access', () => {
	// A directive the engine does not know refuses nothing and is logged as an error on every page.
	it('names only directives this engine knows', () => {
		expect(/const SHUT =\s*"([^"]*)"/.exec(source)?.[1]).toBe(
			"worker-src 'none'; frame-src blob: data: http: https:; object-src 'none'",
		)
	})
})
