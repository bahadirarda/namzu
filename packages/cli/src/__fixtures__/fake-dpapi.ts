/**
 * A stand-in for Windows data protection, for tests that must run on any platform.
 *
 * `fakeHelper` is a `DpapiHelper` whose "blob" is the bytes xor-ed and tagged with an account name, so
 * the cases a caller must handle (another account, a damaged blob) arise without Windows. `fakeRun`
 * is the same thing one level down: it answers the `namzu-native/1` lines the adapter writes to the
 * helper's input, the way `crates/namzu-native` does, so the adapter's framing is tested too.
 */

import {
	DPAPI_ENTROPY,
	DpapiError,
	type DpapiHelper,
} from '../integrations/credentials/dpapi-helper.js'

const MARKER = Buffer.from('FAKE1')

const xor = (data: Uint8Array): Buffer => Buffer.from(Uint8Array.from(data, (b) => b ^ 0xa5))

export function fakeProtect(data: Uint8Array, account: string, entropy = DPAPI_ENTROPY): Buffer {
	const tag = Buffer.from(`${account}\u0000${entropy}\u0000`, 'utf8')
	return Buffer.concat([MARKER, Buffer.from([tag.length]), tag, xor(data)])
}

/** `null` when the blob was not made for this account and entropy, or is damaged. */
export function fakeUnprotect(
	blob: Uint8Array,
	account: string,
	entropy = DPAPI_ENTROPY,
): Buffer | null {
	const bytes = Buffer.from(blob)
	if (bytes.length < MARKER.length + 1 || !bytes.subarray(0, MARKER.length).equals(MARKER))
		return null
	const length = bytes[MARKER.length] as number
	const start = MARKER.length + 1
	const tag = bytes.subarray(start, start + length)
	if (tag.length !== length) return null
	if (!tag.equals(Buffer.from(`${account}\u0000${entropy}\u0000`, 'utf8'))) return null
	return xor(bytes.subarray(start + length))
}

export interface FakeHelper extends DpapiHelper {
	calls: { protect: number; unprotect: number }
	/** Make the next calls behave as another Windows account. */
	account: string
	/** Pretend there is no helper. */
	missing: boolean
}

export function fakeHelper(account = 'ada'): FakeHelper {
	const helper: FakeHelper = {
		calls: { protect: 0, unprotect: 0 },
		account,
		missing: false,
		path: () => (helper.missing ? undefined : 'C:\\fake\\namzu-native.exe'),
		protect(data) {
			helper.calls.protect++
			if (helper.missing) throw new DpapiError('the Windows helper is missing', 'helper-missing')
			return fakeProtect(data, helper.account)
		},
		unprotect(blob) {
			helper.calls.unprotect++
			if (helper.missing) throw new DpapiError('the Windows helper is missing', 'helper-missing')
			const opened = fakeUnprotect(blob, helper.account)
			if (opened === null) throw new DpapiError('could not be opened', 'unprotect-failed')
			return opened
		},
	}
	return helper
}

export interface FakeRunOptions {
	account?: string
	/** The capability list `hello` reports. */
	caps?: readonly string[]
	/** Replace the answer to the op line (an object written as a line); its id is filled in. */
	answer?: (op: Record<string, unknown>) => Record<string, unknown> | undefined
}

export const UNPROTECT_FAILED =
	'the blob could not be opened: it was not protected for this user on this machine with this entropy, or it is damaged'

/** What the helper writes for the lines the adapter wrote. Records the lines it was given. */
export function fakeRun(options: FakeRunOptions = {}) {
	const seen: Record<string, unknown>[] = []
	const run = (_path: string, input: string): { stdout: string } => {
		const out: string[] = []
		for (const text of input.split('\n')) {
			if (text.trim() === '') continue
			const line = JSON.parse(text) as Record<string, unknown>
			seen.push(line)
			if (line.op === 'hello') {
				out.push(
					JSON.stringify({
						id: line.id,
						ok: true,
						version: '0.0.0',
						caps: options.caps ?? ['dpapi'],
					}),
				)
			} else if (line.op === 'protect' || line.op === 'unprotect') {
				const custom = options.answer?.(line)
				if (custom !== undefined) {
					out.push(JSON.stringify({ ...custom, id: line.id }))
					continue
				}
				const data = Buffer.from(String(line.data), 'base64')
				const entropy =
					typeof line.entropy === 'string'
						? Buffer.from(line.entropy, 'base64').toString('utf8')
						: ''
				if (line.op === 'protect') {
					out.push(
						JSON.stringify({
							id: line.id,
							ok: true,
							data: fakeProtect(data, options.account ?? 'ada', entropy).toString('base64'),
						}),
					)
				} else {
					const opened = fakeUnprotect(data, options.account ?? 'ada', entropy)
					out.push(
						JSON.stringify(
							opened === null
								? { id: line.id, ok: false, code: 'unprotect_failed', message: UNPROTECT_FAILED }
								: { id: line.id, ok: true, data: opened.toString('base64') },
						),
					)
				}
			} else if (line.op === 'quit') {
				out.push(JSON.stringify({ id: line.id, ok: true }))
			}
		}
		return { stdout: `${out.join('\n')}\n` }
	}
	return { run, seen }
}
