/**
 * Linux Secret Service (GNOME Keyring, KWallet's bridge, KeePassXC) through `secret-tool`, which is
 * libsecret's command line: no native module.
 *
 * A secret never appears in a process list: `secret-tool store` reads the value from standard input,
 * and `secret-tool lookup` prints it on standard output. An item is found by two attributes, `service`
 * and `account`.
 *
 * Where there is no Secret Service (WSL, servers, a container) `secret-tool` is either missing or has
 * no bus to talk to; both are reported in plain words and nothing else is tried.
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

const LABEL = 'Secret Service'
const TOOL = 'secret-tool'

/** Services keep items well beyond this, but a small inline item keeps D-Bus messages small. */
export const SECRET_SERVICE_MAX_VALUE_BYTES = 3000

const SAFE_NAME = /^[A-Za-z0-9._-]+$/u

function checkName(value: string, what: string): string {
	if (!SAFE_NAME.test(value))
		throw new OsStoreError('other', `The ${what} for ${LABEL} is not a plain name.`)
	return value
}

export function classifySecretToolOutput(stderr: string): OsStoreProblem {
	if (
		/cannot autolaunch d-bus|DBUS_SESSION_BUS_ADDRESS|could not connect|DBus\.Error\.(ServiceUnknown|NoServer|NotSupported)|not provided by any \.service|failed to connect|no such file or directory/iu.test(
			stderr,
		)
	)
		return 'no-bus'
	if (/locked|failed to unlock|unlock/iu.test(stderr)) return 'locked'
	if (/access denied|denied|dismissed|cancel/iu.test(stderr)) return 'denied'
	if (/too (large|long|big)|message too/iu.test(stderr)) return 'too-large'
	return 'other'
}

export function createSecretServiceDriver(run: CommandRunner = runCommand): OsKeyDriver {
	const fail = (problem: OsStoreProblem, status: number | null): never => {
		throw new OsStoreError(problem, osProblemSentence(problem, LABEL, { tool: TOOL, code: status }))
	}
	const spawnFailure = (errorCode: string | undefined): void => {
		if (errorCode === 'ENOENT') fail('not-installed', null)
		if (errorCode === 'ETIMEDOUT') fail('timeout', null)
		if (errorCode !== undefined) fail('other', null)
	}
	const attributes = (service: string, account: string): string[] => [
		'service',
		checkName(service, 'service'),
		'account',
		checkName(account, 'account'),
	]
	return {
		id: 'secret-service',
		label: LABEL,
		maxValueBytes: SECRET_SERVICE_MAX_VALUE_BYTES,
		read(service, account) {
			const result = run(TOOL, ['lookup', ...attributes(service, account)], {
				timeoutMs: OS_STORE_TIMEOUT_MS,
			})
			spawnFailure(result.errorCode)
			if (result.status === 0) return result.stdout
			// No match is an exit status of 1 with nothing on standard error.
			if (result.status === 1 && result.stderr.trim() === '') return null
			return fail(classifySecretToolOutput(result.stderr), result.status)
		},
		write(service, account, value) {
			// The value is the standard input; the arguments name only the label and the attributes.
			const result = run(TOOL, ['store', '--label=Namzu', ...attributes(service, account)], {
				input: value,
				timeoutMs: OS_STORE_TIMEOUT_MS,
			})
			spawnFailure(result.errorCode)
			if (result.status !== 0) fail(classifySecretToolOutput(result.stderr), result.status)
		},
		erase(service, account) {
			const result = run(TOOL, ['clear', ...attributes(service, account)], {
				timeoutMs: OS_STORE_TIMEOUT_MS,
			})
			spawnFailure(result.errorCode)
			if (result.status === 0) return
			if (result.status === 1 && result.stderr.trim() === '') return
			fail(classifySecretToolOutput(result.stderr), result.status)
		},
	}
}
