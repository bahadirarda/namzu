import { describe, expect, it, vi } from 'vitest'
import { LinuxX11Adapter } from '../adapters/linux-x11.js'
import { runCommandOrThrow } from '../util/spawn.js'

vi.mock('../util/spawn.js', async (original) => ({
	...(await original<typeof import('../util/spawn.js')>()),
	hasExecutable: vi.fn(async () => true),
	runCommandOrThrow: vi.fn(async () => ({
		stdout: Buffer.from('1920 1080'),
		stderr: '',
		exitCode: 0,
		timedOut: false,
		signal: null,
	})),
}))

describe('the environment given to the driver', () => {
	it('reaches xdotool and maim, not only the built-in capture', async () => {
		const env = { DISPLAY: ':42', XAUTHORITY: '/somewhere/auth' }
		const adapter = await LinuxX11Adapter.create({
			env,
			preferMaim: true,
			capture: async () => ({ data: Buffer.alloc(0), width: 1, height: 1 }),
		})
		await adapter.getDisplayGeometry()
		await adapter.execute({ type: 'screenshot' }).catch(() => undefined)
		const calls = vi.mocked(runCommandOrThrow).mock.calls
		expect(calls.map((c) => c[0])).toEqual(expect.arrayContaining(['xdotool', 'maim']))
		for (const call of calls) expect(call[2]).toMatchObject({ env })
	})
})
