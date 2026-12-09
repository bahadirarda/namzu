/**
 * The adapter to the Windows helper: where it finds it, what it writes to it, and what it makes of
 * what comes back. The helper is a fake that answers the `namzu-native/1` lines the way the real one
 * does; the lines themselves are held to `conformance/namzu-native/dpapi.json`, the file the Rust side
 * is held to. The real Windows call runs only in CI (the `windows-helper` job).
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { UNPROTECT_FAILED, fakeRun } from '../../__fixtures__/fake-dpapi.js'
import {
	DPAPI_ENTROPY,
	DpapiError,
	HELPER_MISSING_MESSAGE,
	NOT_WINDOWS_MESSAGE,
	createDpapiHelper,
	dpapiHelperFromEnv,
} from './dpapi-helper.js'

interface Vectors {
	entropy: { text: string; base64: string }
	maxDataBytes: number
	requests: Array<{ name: string; wire: Record<string, unknown> }>
	replies: Array<{ name: string; op: string; wire: Record<string, unknown> }>
	failures: Array<{ op: string; code: string; message: string }>
	sizes: Array<{ bytes: number; base64Sha256: string }>
}

const vectors = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../../../../../conformance/namzu-native/dpapi.json', import.meta.url)),
		'utf8',
	),
) as Vectors

const HELPER = 'C:\\Namzu\\resources\\native\\namzu-native.exe'
const present = (path: string): boolean => path === HELPER
const win = { platform: 'win32' as const, exists: present }
const withHelper = { ...win, env: { NAMZU_NATIVE_HELPER: HELPER } }

const fill = (n: number): Buffer =>
	Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255))

describe('finding the helper', () => {
	it('reads the variable Desktop sets, then the older name, and honours off', () => {
		expect(dpapiHelperFromEnv({ NAMZU_NATIVE_HELPER: ' C:\\h.exe ' })).toBe('C:\\h.exe')
		expect(dpapiHelperFromEnv({ NAMZU_WIN_HELPER: 'C:\\old.exe' })).toBe('C:\\old.exe')
		expect(dpapiHelperFromEnv({ NAMZU_NATIVE_HELPER: ' ', NAMZU_WIN_HELPER: 'C:\\old.exe' })).toBe(
			'C:\\old.exe',
		)
		for (const off of ['off', '0', 'false', 'no', 'none']) {
			expect(dpapiHelperFromEnv({ NAMZU_NATIVE_HELPER: off })).toBeUndefined()
		}
		expect(dpapiHelperFromEnv({})).toBeUndefined()
	})

	it('says the helper is missing, and does not start anything, when there is none', () => {
		const { run, seen } = fakeRun()
		for (const helper of [
			createDpapiHelper({ ...win, env: {}, run }),
			createDpapiHelper({ ...win, env: { NAMZU_NATIVE_HELPER: 'C:\\gone.exe' }, run }),
			createDpapiHelper({ ...win, env: { NAMZU_NATIVE_HELPER: 'off' }, run }),
		]) {
			expect(helper.path()).toBeUndefined()
			expect(() => helper.protect(Buffer.from('x'))).toThrow(
				expect.objectContaining({ reason: 'helper-missing', message: HELPER_MISSING_MESSAGE }),
			)
		}
		expect(seen).toEqual([])
	})

	it('says it is Windows only elsewhere, even with a path set', () => {
		const { run, seen } = fakeRun()
		const helper = createDpapiHelper({
			platform: 'linux',
			exists: () => true,
			env: { NAMZU_NATIVE_HELPER: '/x/helper' },
			run,
		})
		expect(helper.path()).toBeUndefined()
		expect(() => helper.unprotect(Buffer.from('x'))).toThrow(
			expect.objectContaining({ reason: 'helper-missing', message: NOT_WINDOWS_MESSAGE }),
		)
		expect(seen).toEqual([])
	})
})

describe('the lines it writes, held to the conformance vectors', () => {
	it('writes hello, the op and quit, with the entropy Namzu fixes, as the vectors spell them', () => {
		expect(vectors.entropy.text).toBe(DPAPI_ENTROPY)
		expect(Buffer.from(DPAPI_ENTROPY).toString('base64')).toBe(vectors.entropy.base64)
		const { run, seen } = fakeRun()
		const helper = createDpapiHelper({ ...withHelper, run })
		const secret = vectors.requests[0]?.wire.data as string
		const blob = helper.protect(Buffer.from(secret, 'base64'))
		helper.unprotect(blob)
		const protect = vectors.requests.find((r) => r.name === 'protect, with entropy')?.wire
		const unprotect = vectors.requests.find((r) => r.name === 'unprotect, with entropy')?.wire
		expect(seen.map((line) => line.op)).toEqual([
			'hello',
			'protect',
			'quit',
			'hello',
			'unprotect',
			'quit',
		])
		expect(seen[1]).toEqual(protect)
		expect(seen[4]).toEqual({ ...unprotect, id: 2, data: Buffer.from(blob).toString('base64') })
	})

	it('hands the secret over the pipe, never in an argument', () => {
		const args: string[][] = []
		const { run } = fakeRun()
		const helper = createDpapiHelper({
			...withHelper,
			run: (path, input) => {
				args.push([path])
				return run(path, input)
			},
		})
		helper.protect(Buffer.from('a-secret'))
		expect(args).toEqual([[HELPER]])
	})
})

describe('what it makes of the answers', () => {
	it('round-trips every size in the vectors, and the framing is the one the vectors pin', () => {
		const { run } = fakeRun()
		const helper = createDpapiHelper({ ...withHelper, run })
		for (const size of vectors.sizes) {
			const secret = fill(size.bytes)
			expect(createHash('sha256').update(secret.toString('base64')).digest('hex')).toBe(
				size.base64Sha256,
			)
			expect(helper.unprotect(helper.protect(secret)).equals(secret)).toBe(true)
		}
		expect(Math.max(...vectors.sizes.map((s) => s.bytes))).toBe(65536)
	})

	it('reads the reply vectors', () => {
		const reply = (name: string) =>
			vectors.replies.find((r) => r.name === name)?.wire as Record<string, unknown>
		const protectedOk = createDpapiHelper({
			...withHelper,
			run: fakeRun({ answer: () => ({ ...reply('protected'), id: undefined }) }).run,
		})
		expect(protectedOk.protect(Buffer.from('x')).toString('base64')).toBe(reply('protected').data)
		const unprotectedOk = createDpapiHelper({
			...withHelper,
			run: fakeRun({ answer: () => ({ ...reply('unprotected'), id: undefined }) }).run,
		})
		expect(unprotectedOk.unprotect(Buffer.from('x')).toString('base64')).toBe(
			reply('unprotected').data,
		)
	})

	it('maps the failure vectors to plain errors, one for every blob that cannot be opened', () => {
		const open = vectors.failures.find((f) => f.code === 'unprotect_failed')
		expect(open?.message).toBe(UNPROTECT_FAILED)
		const other = createDpapiHelper({ ...withHelper, run: fakeRun({ account: 'bob' }).run })
		const blob = createDpapiHelper({ ...withHelper, run: fakeRun({ account: 'ada' }).run }).protect(
			Buffer.from('s'),
		)
		let caught: unknown
		try {
			other.unprotect(blob)
		} catch (error) {
			caught = error
		}
		expect(caught).toBeInstanceOf(DpapiError)
		expect((caught as DpapiError).reason).toBe('unprotect-failed')
		const refused = createDpapiHelper({
			...withHelper,
			run: fakeRun({ answer: () => ({ ok: false, code: 'protect_failed', message: 'x' }) }).run,
		})
		expect(() => refused.protect(Buffer.from('s'))).toThrow(
			expect.objectContaining({ reason: 'protect-failed' }),
		)
	})

	it('reports a helper that is too old, cannot start, or answers nonsense', () => {
		const reasonOf = (helper: ReturnType<typeof createDpapiHelper>): string => {
			try {
				helper.protect(Buffer.from('s'))
			} catch (error) {
				return `${(error as DpapiError).reason}: ${(error as Error).message}`
			}
			return 'no error'
		}
		expect(
			reasonOf(createDpapiHelper({ ...withHelper, run: fakeRun({ caps: ['uia'] }).run })),
		).toMatch(/^helper-unusable: .*too old/)
		expect(
			reasonOf(createDpapiHelper({ ...withHelper, run: () => ({ stdout: '', failed: 'EACCES' }) })),
		).toMatch(/^helper-unusable: .*EACCES/)
		expect(
			reasonOf(createDpapiHelper({ ...withHelper, run: () => ({ stdout: 'not json\n' }) })),
		).toMatch(/^helper-unusable: .*no answer to hello/)
		expect(
			reasonOf(
				createDpapiHelper({
					...withHelper,
					run: fakeRun({ answer: () => ({ ok: false, code: 'unknown_op' }) }).run,
				}),
			),
		).toMatch(/^helper-unusable: .*unknown_op/)
		expect(
			reasonOf(
				createDpapiHelper({ ...withHelper, run: fakeRun({ answer: () => ({ ok: true }) }).run }),
			),
		).toMatch(/^helper-unusable: .*without data/)
	})
})
