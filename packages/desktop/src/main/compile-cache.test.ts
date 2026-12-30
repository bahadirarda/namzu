import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { COMPILE_CACHE_WRITE_MS, keepCompiledCode } from './compile-cache.js'

function host(overrides: { enable?: () => void; flush?: () => void } = {}) {
	const calls: string[] = []
	const timers: { run: () => unknown; ms: number }[] = []
	return {
		calls,
		timers,
		module: {
			enableCompileCache: (directory: string) => {
				overrides.enable?.()
				calls.push(`enable ${directory}`)
			},
			flushCompileCache: () => {
				calls.push('flush')
				overrides.flush?.()
			},
		},
		setTimer: (run: () => unknown, ms: number) => {
			timers.push({ run, ms })
			return { unref: () => undefined }
		},
	}
}

it('turns the cache on in the named folder and writes it once the start is over', () => {
	const at = host()
	keepCompiledCode({
		directory: '/profile/compile-cache',
		version: '2.0.0',
		module: at.module,
		setTimer: at.setTimer,
	})
	expect(at.calls).toEqual([`enable ${join('/profile/compile-cache', '2.0.0')}`])
	expect(at.timers.map((timer) => timer.ms)).toEqual([COMPILE_CACHE_WRITE_MS])
	at.timers[0]?.run()
	expect(at.calls).toEqual([`enable ${join('/profile/compile-cache', '2.0.0')}`, 'flush'])
})

it('never keeps the app from starting', () => {
	const refused = () => {
		throw new Error('read-only')
	}
	const off = host({ enable: refused })
	expect(() =>
		keepCompiledCode({ directory: '/d', version: '1', module: off.module, setTimer: off.setTimer }),
	).not.toThrow()
	const unwritable = host({ flush: refused })
	keepCompiledCode({
		directory: '/d',
		version: '1',
		module: unwritable.module,
		setTimer: unwritable.setTimer,
	})
	expect(() => unwritable.timers[0]?.run()).not.toThrow()
	expect(() => keepCompiledCode({ directory: '/d', version: '1', module: {} })).not.toThrow()
})

it('removes what other versions compiled once its own is written', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'compile-cache-'))
	try {
		for (const version of ['1.0.0', '2.0.0']) {
			mkdirSync(join(directory, version, 'v24'), { recursive: true })
			writeFileSync(join(directory, version, 'v24', 'entry'), 'code')
		}
		const at = host()
		keepCompiledCode({ directory, version: '2.0.0', module: at.module, setTimer: at.setTimer })
		expect(existsSync(join(directory, '1.0.0'))).toBe(true)
		await at.timers[0]?.run()
		expect(existsSync(join(directory, '1.0.0'))).toBe(false)
		expect(existsSync(join(directory, '2.0.0', 'v24', 'entry'))).toBe(true)
	} finally {
		rmSync(directory, { recursive: true, force: true })
	}
})
