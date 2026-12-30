/** The environment a session left running is started with. The holder is stood in for. */
import { describe, expect, it, vi } from 'vitest'

const started = vi.hoisted(() => ({ env: {} as NodeJS.ProcessEnv }))

vi.mock('../launch.js', () => ({
	HeldElsewhere: class extends Error {},
	startKept: async (options: { env: NodeJS.ProcessEnv }) => {
		started.env = options.env
		return { record: { id: 'ab12cd34' } }
	},
}))
vi.mock('../list.js', () => ({ listKept: async () => [] }))

const { keep } = await import('../start.js')
const { handOver } = await import('../open.js')

const start = (env: NodeJS.ProcessEnv) =>
	keep({ namzuHome: '/h', entry: 'bin.js', options: [], cwd: '/w', env, cols: 80, rows: 24 })

describe('what a session left running is started with', () => {
	it('is not told the terminal has no colour because a script started it', async () => {
		await start({ TERM: 'dumb', PATH: '/bin' })
		expect(started.env.TERM).toBeUndefined()

		await start({ TERM: 'xterm-kitty' })
		expect(started.env.TERM).toBe('xterm-kitty')
	})

	it('is told the background of the terminal it left, which nobody there can be asked', async () => {
		vi.spyOn(process.stdout, 'write').mockReturnValue(true)
		const next = {
			kind: 'background',
			conversationId: 'c1',
			choice: { mode: 'prompt' },
		} as const

		await handOver({ namzuHome: '/h', options: [], next: { ...next, background: 'light' } })
		expect(started.env.COLORFGBG).toBe('0;15')

		await handOver({ namzuHome: '/h', options: [], next: { ...next, background: 'dark' } })
		expect(started.env.COLORFGBG).toBe('15;0')
		vi.restoreAllMocks()
	})
})
