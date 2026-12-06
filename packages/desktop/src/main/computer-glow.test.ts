import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GLOW_TIMELINE_SOURCE, glowPage } from './computer-glow-page.js'
import { ComputerGlow, type ComputerGlowHost, type GlowSurface } from './computer-glow.js'

function setup(options: { enabled?: () => Promise<boolean> | boolean; available?: boolean } = {}) {
	const log: string[] = []
	const host: ComputerGlowHost = {
		available: options.available ?? true,
		enabled: options.enabled ?? (() => true),
		create: (): GlowSurface => {
			log.push('create')
			return {
				on: (waiting) => log.push(waiting ? 'on:waiting' : 'on'),
				off: () => log.push('off'),
			}
		},
	}
	return { glow: new ComputerGlow(host), log }
}

const settle = async (): Promise<void> => {
	for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('the glow the Desktop app draws', () => {
	it('shows with the run, dims while it waits, and goes with it', async () => {
		const { glow, log } = setup()
		glow.run('active')
		await settle()
		glow.run('active')
		glow.run('waiting')
		glow.run('waiting')
		glow.run('active')
		glow.run('idle')
		expect(log).toEqual(['create', 'on', 'on:waiting', 'on', 'off'])
		expect(glow.shown).toBe(false)
	})

	it('shows nothing where the native helper draws it, or when the setting is off', async () => {
		const unavailable = setup({ available: false })
		unavailable.glow.run('active')
		await settle()
		expect(unavailable.log).toEqual([])
		const off = setup({ enabled: () => false })
		off.glow.run('active')
		await settle()
		expect(off.log).toEqual([])
	})

	it('shows nothing when the run ended before the setting was read', async () => {
		let answer: (v: boolean) => void = () => undefined
		const { glow, log } = setup({
			enabled: () =>
				new Promise<boolean>((resolve) => {
					answer = resolve
				}),
		})
		glow.run('active')
		glow.run('idle')
		answer(true)
		await settle()
		expect(log).toEqual([])
	})

	it('shows the glow when the setting cannot be read', async () => {
		const { glow, log } = setup({ enabled: () => Promise.reject(new Error('no engine')) })
		glow.run('active')
		await settle()
		expect(log).toEqual(['create', 'on'])
	})
})

// The page's copy of the timeline is held to the same vectors as the helper and the package.
const vectors = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../../../../conformance/namzu-native/presence.json', import.meta.url)),
		'utf8',
	),
) as {
	tolerance: number
	scenarios: {
		name: string
		steps: { t: number; op: 'on' | 'dim' | 'off' | 'beat' }[]
		probes: { t: number; level: number | null }[]
	}[]
}

interface Timeline {
	on(now: number, dim: boolean): void
	off(now: number): void
	heartbeat(now: number): void
	level(now: number): number | undefined
}

describe('the glow page, held to conformance/namzu-native/presence.json', () => {
	const Timeline = new Function(
		`${GLOW_TIMELINE_SOURCE}; return GlowTimeline`,
	)() as new () => Timeline
	for (const scenario of vectors.scenarios)
		it(scenario.name, () => {
			for (const probe of scenario.probes) {
				const line = new Timeline()
				for (const step of scenario.steps) {
					if (step.t > probe.t) continue
					if (step.op === 'on') line.on(step.t, false)
					else if (step.op === 'dim') line.on(step.t, true)
					else if (step.op === 'off') line.off(step.t)
					else line.heartbeat(step.t)
				}
				const got = line.level(probe.t)
				if (probe.level === null) expect(got, `at ${probe.t}`).toBeUndefined()
				else
					expect(Math.abs((got as number) - probe.level), `at ${probe.t}`).toBeLessThan(
						vectors.tolerance,
					)
			}
		})

	it('draws a ring only where the window cannot be kept out of a screenshot', () => {
		expect(glowPage(false)).toContain('inset 0 0 36px')
		expect(glowPage(true)).not.toContain('inset 0 0 36px')
		expect(glowPage(true)).toContain('border:2px solid')
	})

	it('reads and takes no input', () => {
		const page = glowPage(false)
		expect(page).toContain('pointer-events:none')
		expect(page).not.toMatch(/<(button|input|a)\b/)
	})
})
