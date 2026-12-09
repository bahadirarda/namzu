/**
 * macOS Keychain through the system `security` command: no native module.
 *
 * A secret must never appear in a process list, so it is never an argument. The write goes through
 * `security -i` (its command-line mode), which reads its commands from standard input: the item's
 * data is sent there, as hex (`-X`), and the command line that starts the process names no secret.
 * Reading uses `find-generic-password -w`, which prints the item's data on standard output.
 * Items are generic passwords, one per service and account, kept in the user's login keychain.
 *
 * `security -i` has a limited line length, so an item over `MAC_MAX_VALUE_BYTES` is not sent: the
 * backend keeps that value in its encrypted file and sends only a small key (see `os-backend.ts`).
 */

import {
	type CommandRunner,
	OS_STORE_TIMEOUT_MS,
	type OsKeyDriver,
	OsStoreError,
	type OsStoreProblem,
	osProblemSentence,
	runCommand,
} from './os-store.js'

const LABEL = 'macOS Keychain'
const TOOL = 'security'

/** Well under the command mode's line limit once the value is written as hex. */
export const MAC_MAX_VALUE_BYTES = 1200

const SAFE_NAME = /^[A-Za-z0-9._-]+$/u

function checkName(value: string, what: string): string {
	if (!SAFE_NAME.test(value))
		throw new OsStoreError('other', `The ${what} for ${LABEL} is not a plain name.`)
	return value
}

/** What the command said, classed. `absent` is not an error: the item is not there. */
export function classifyMacOutput(
	status: number | null,
	stderr: string,
): OsStoreProblem | 'absent' {
	const text = stderr
	if (status === 44 || /could not be found|errSecItemNotFound|-25300/iu.test(text)) return 'absent'
	if (
		/user interaction is not allowed|errSecInteractionNotAllowed|-25308|keychain.*locked|locked/iu.test(
			text,
		)
	)
		return 'locked'
	if (
		/user canceled|user cancelled|-128\b|denied|authori[sz]ation|errSecAuthFailed|-25293|not allowed/iu.test(
			text,
		)
	)
		return 'denied'
	if (/too (large|long|big)/iu.test(text)) return 'too-large'
	return 'other'
}

const ERRORISH =
	/(SecKeychain|SecItem|errSec|security:|could not|failed|denied|not allowed|cancel|-\d{4,5}\b)/iu

export function createMacKeychainDriver(run: CommandRunner = runCommand): OsKeyDriver {
	const fail = (problem: OsStoreProblem, status: number | null): never => {
		throw new OsStoreError(problem, osProblemSentence(problem, LABEL, { tool: TOOL, code: status }))
	}
	const spawnFailure = (errorCode: string | undefined): void => {
		if (errorCode === 'ENOENT') fail('not-installed', null)
		if (errorCode === 'ETIMEDOUT') fail('timeout', null)
		if (errorCode !== undefined) fail('other', null)
	}
	return {
		id: 'macos-keychain',
		label: LABEL,
		maxValueBytes: MAC_MAX_VALUE_BYTES,
		read(service, account) {
			const result = run(
				TOOL,
				[
					'find-generic-password',
					'-s',
					checkName(service, 'service'),
					'-a',
					checkName(account, 'account'),
					'-w',
				],
				{ timeoutMs: OS_STORE_TIMEOUT_MS },
			)
			spawnFailure(result.errorCode)
			if (result.status === 0) return result.stdout.replace(/\r?\n$/u, '')
			const kind = classifyMacOutput(result.status, result.stderr)
			if (kind === 'absent') return null
			return fail(kind, result.status)
		},
		write(service, account, value) {
			const hex = Buffer.from(value, 'utf8').toString('hex')
			// The secret rides on standard input only; the arguments below name no secret.
			const line = `add-generic-password -U -s ${checkName(service, 'service')} -a ${checkName(account, 'account')} -l namzu -X ${hex}\n`
			const result = run(TOOL, ['-i'], { input: line, timeoutMs: OS_STORE_TIMEOUT_MS })
			spawnFailure(result.errorCode)
			// The command mode can report a failed command on standard error and still exit 0, so
			// both are read. Anything it said that is not an error is ignored; the backend reads the
			// item back afterwards, which is the final check.
			if (result.status !== 0 || ERRORISH.test(result.stderr)) {
				const kind = classifyMacOutput(result.status, result.stderr)
				fail(kind === 'absent' ? 'other' : kind, result.status)
			}
		},
		erase(service, account) {
			const result = run(
				TOOL,
				[
					'delete-generic-password',
					'-s',
					checkName(service, 'service'),
					'-a',
					checkName(account, 'account'),
				],
				{ timeoutMs: OS_STORE_TIMEOUT_MS },
			)
			spawnFailure(result.errorCode)
			if (result.status === 0) return
			const kind = classifyMacOutput(result.status, result.stderr)
			if (kind === 'absent') return
			fail(kind, result.status)
		},
	}
}
