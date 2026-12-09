import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	forgetDerivedEnvironment,
	handOverEnvironment,
	releaseDerivedEnvironment,
	rememberDerivedEnvironment,
} from './derived-environment.js'

afterEach(() => forgetDerivedEnvironment())

describe('handOverEnvironment', () => {
	it('drops what Desktop derived and the one-shot update marker, and keeps the rest', () => {
		rememberDerivedEnvironment({
			NAMZU_PAL_COMPUTER_ENGINE: 'wslc',
			NAMZU_PAL_COMPUTER_BUNDLE: 'C:\\N\\app-1.0.0\\resources\\pal-computer',
		})
		expect(
			handOverEnvironment({
				NAMZU_PAL_COMPUTER_ENGINE: 'wslc',
				NAMZU_PAL_COMPUTER_BUNDLE: 'C:\\N\\app-1.0.0\\resources\\pal-computer',
				NAMZU_UPDATE_RELAUNCH: '1',
				PATH: 'x',
			}),
		).toEqual({ PATH: 'x' })
	})

	it('keeps a value the person set or that changed since Desktop set it', () => {
		rememberDerivedEnvironment({ NAMZU_PAL_COMPUTER_ENGINE: 'wslc' })
		expect(handOverEnvironment({ NAMZU_PAL_COMPUTER_ENGINE: 'docker' })).toEqual({
			NAMZU_PAL_COMPUTER_ENGINE: 'docker',
		})
	})

	it('does not touch the environment it was given', () => {
		rememberDerivedEnvironment({ A: '1' })
		const env = { A: '1' }
		handOverEnvironment(env)
		expect(env).toEqual({ A: '1' })
	})
})

describe('releaseDerivedEnvironment', () => {
	it('removes the derived variables and puts them back on request', () => {
		rememberDerivedEnvironment({ A: '1' })
		const env: NodeJS.ProcessEnv = { A: '1', B: '2' }
		const restore = releaseDerivedEnvironment(env)
		expect(env).toEqual({ B: '2' })
		restore()
		expect(env).toEqual({ A: '1', B: '2' })
	})
})

describe('the helper and launcher spawns', () => {
	it('start the next app without what this app derived', async () => {
		const spawn = vi.fn(() => ({ unref() {}, once() {} }))
		vi.resetModules()
		vi.doMock('node:child_process', async (original) => ({
			...(await original<typeof import('node:child_process')>()),
			spawn,
		}))
		const derived = await import('./derived-environment.js')
		derived.rememberDerivedEnvironment({ NAMZU_PAL_COMPUTER_BUNDLE: 'C:\\N\\app-1\\resources' })
		process.env.NAMZU_PAL_COMPUTER_BUNDLE = 'C:\\N\\app-1\\resources'
		try {
			const handover = await import('./update-handover.js')
			const tools = await import('./update-layout-tools.js')
			const quiesce = await import('./update-quiesce.js')
			quiesce.detached('Namzu.exe', ['--schedule-daemon'], 'C:\\N')
			handover.realSpawn('helper.exe', [])
			tools.realSpawn('Namzu.exe', [], 'C:\\N')
			expect(spawn).toHaveBeenCalledTimes(3)
			for (const call of spawn.mock.calls as unknown as [
				string,
				string[],
				{ env: NodeJS.ProcessEnv },
			][])
				expect(call[2].env).not.toHaveProperty('NAMZU_PAL_COMPUTER_BUNDLE')
		} finally {
			process.env.NAMZU_PAL_COMPUTER_BUNDLE = undefined
			// biome-ignore lint/performance/noDelete: an environment entry must be removed
			delete process.env.NAMZU_PAL_COMPUTER_BUNDLE
			vi.doUnmock('node:child_process')
			vi.resetModules()
		}
	})
})
