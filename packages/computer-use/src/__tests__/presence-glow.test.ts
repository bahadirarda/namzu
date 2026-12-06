import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GlowTimeline, glowAlpha } from '../presence/glow.js'

// The vectors are shared with crates/namzu-native-core: both are held to the same file.
const vectors = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../../../../conformance/namzu-native/presence.json', import.meta.url)),
		'utf8',
	),
) as {
	tolerance: number
	glowAlpha: { ms: number; alpha: number }[]
	scenarios: {
		name: string
		steps: { t: number; op: 'on' | 'dim' | 'off' | 'beat' }[]
		probes: { t: number; level: number | null }[]
	}[]
}

describe('the glow, held to conformance/namzu-native/presence.json', () => {
	for (const c of vectors.glowAlpha)
		it(`breathes ${c.alpha} at ${c.ms} ms`, () => {
			expect(Math.abs(glowAlpha(c.ms) - c.alpha)).toBeLessThan(vectors.tolerance)
		})

	for (const scenario of vectors.scenarios)
		it(scenario.name, () => {
			for (const probe of scenario.probes) {
				const glow = new GlowTimeline()
				// Only the calls made at or before the probe have happened.
				for (const step of scenario.steps) {
					if (step.t > probe.t) continue
					if (step.op === 'on') glow.on(step.t, false)
					else if (step.op === 'dim') glow.on(step.t, true)
					else if (step.op === 'off') glow.off(step.t)
					else glow.heartbeat(step.t)
				}
				const got = glow.level(probe.t)
				if (probe.level === null) expect(got, `at ${probe.t}`).toBeUndefined()
				else {
					expect(got, `at ${probe.t}`).toBeDefined()
					expect(Math.abs((got as number) - probe.level), `at ${probe.t}`).toBeLessThan(
						vectors.tolerance,
					)
				}
			}
		})
})
