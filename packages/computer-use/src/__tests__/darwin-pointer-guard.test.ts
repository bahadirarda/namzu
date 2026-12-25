import { describe, expect, it, vi } from 'vitest'

const commands = vi.hoisted(() => [] as string[])
vi.mock('../util/spawn.js', () => ({
	hasExecutable: async () => true,
	runCommand: async () => ({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 0 }),
	runCommandOrThrow: async (command: string) => {
		commands.push(command)
		return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 0, timedOut: false }
	},
}))

const { DarwinAdapter } = await import('../adapters/darwin.js')

describe('verified display pointer actions', () => {
	it('refuses all global pointer gestures without an accessibility helper', async () => {
		const adapter = await DarwinAdapter.create({ verifyPointerOwner: true })
		commands.length = 0
		const point = { x: 10, y: 20 }
		await expect(adapter.execute({ type: 'mouse_move', to: point })).rejects.toThrow(
			/verified window/,
		)
		await expect(
			adapter.execute({ type: 'mouse_click', at: point, button: 'left' }),
		).rejects.toThrow(/verified window/)
		await expect(
			adapter.execute({ type: 'mouse_drag', from: point, to: point, button: 'left' }),
		).rejects.toThrow(/verified window/)
		expect(commands).toEqual([])
	})
})
