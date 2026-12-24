import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

const spawn = vi.hoisted(() => ({
	hasExecutable: vi.fn(),
	runCommand: vi.fn(),
	runCommandOrThrow: vi.fn(),
}))

vi.mock('../util/spawn.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../util/spawn.js')>()),
	...spawn,
}))

import { planComputerUseHost } from '../plan.js'

/** A directory that stands for PATH, holding these programs as empty files. */
function path(...programs: string[]): string {
	const dir = mkdtempSync(join(tmpdir(), 'plan-path-'))
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
	for (const program of programs) {
		writeFileSync(join(dir, program), '')
		chmodSync(join(dir, program), 0o755)
	}
	return dir
}

describe('planComputerUseHost', () => {
	it('describes the expected host from PATH and the environment, and runs nothing', async () => {
		const env = (PATH: string) => ({ DISPLAY: ':9', PATH, NAMZU_COMPUTER_USE_A11Y: 'off' })
		const equipped = await planComputerUseHost({ platform: 'linux', env: env(path('xdotool')) })
		const without = await planComputerUseHost({ platform: 'linux', env: env(path()) })
		expect(equipped.capabilities).toMatchObject({
			displayServer: 'x11',
			mouse: true,
			keyboard: true,
		})
		expect(without.capabilities).toMatchObject({
			displayServer: 'x11',
			mouse: false,
			keyboard: false,
		})
		for (const run of Object.values(spawn)) expect(run).not.toHaveBeenCalled()
		// It is a description only: nothing can be done through it.
		await expect(equipped.execute({ type: 'screenshot' })).rejects.toThrow('not initialised')
	})
})
