/**
 * The way in to one operating-system secret store, as the vault's OS backend sees it.
 *
 * A driver is deliberately tiny: read, write and erase one text item under a service and an account.
 * Everything else (what goes in the item, how a big value is kept, locking, read-back) is the backend's
 * job, so a fake driver can stand in for every error a real store can give. No driver in this build
 * loads a native module: the macOS one runs the system `security` command, the Linux one runs
 * `secret-tool` (libsecret). Neither ever puts a secret on a command line, where any program that
 * lists processes could read it.
 */

import { spawnSync } from 'node:child_process'

/** What went wrong with a store, in the classes a person can act on. */
export type OsStoreProblem =
	| 'not-installed'
	| 'no-bus'
	| 'locked'
	| 'denied'
	| 'too-large'
	| 'timeout'
	| 'unsupported'
	| 'other'

export interface OsKeyDriver {
	readonly id: 'macos-keychain' | 'secret-service'
	/** The store's name as a person says it. */
	readonly label: string
	/** The longest item text, in bytes, this store takes inline. A longer value goes to the encrypted file. */
	readonly maxValueBytes: number
	/** The item's text, or `null` when there is none. Throws `OsStoreError` for any other answer. */
	read(service: string, account: string): string | null
	/** Keep the text, replacing any held item. Throws `OsStoreError`. */
	write(service: string, account: string, value: string): void
	/** Remove the item. Absence is quiet. Throws `OsStoreError` for any other answer. */
	erase(service: string, account: string): void
}

/** The plain sentence for a problem. Never carries a secret, and never raw output from the store. */
export function osProblemSentence(
	problem: OsStoreProblem,
	label: string,
	options: { readonly tool?: string; readonly code?: number | null } = {},
): string {
	switch (problem) {
		case 'not-installed':
			return options.tool === 'secret-tool'
				? 'The Secret Service command (secret-tool) is not installed, so the operating system store is not available. Install libsecret-tools (the package is called libsecret on some systems) to use it.'
				: `The ${options.tool ?? 'store'} command was not found, so ${label} is not available.`
		case 'no-bus':
			return 'No Secret Service is running (there is no desktop session bus or keyring to talk to), so the operating system store is not available. This is normal in WSL, over SSH and on servers.'
		case 'locked':
			return `${label} is locked. Unlock it, then try again.`
		case 'denied':
			return `${label} did not allow Namzu to use it. Allow the access when it asks, then try again.`
		case 'too-large':
			return `${label} would not take an item that large.`
		case 'timeout':
			return `${label} did not answer in time. A password prompt may be waiting for you.`
		case 'unsupported':
			return `${label} is not available on this system.`
		default:
			return `${label} gave an answer Namzu does not know${options.code === undefined || options.code === null ? '' : ` (exit code ${options.code})`}.`
	}
}

/** Thrown by a driver. The message is a plain sentence; `problem` is the class, for the backend to act on. */
export class OsStoreError extends Error {
	override readonly name = 'OsStoreError'
	readonly problem: OsStoreProblem
	constructor(problem: OsStoreProblem, message: string) {
		super(message)
		this.problem = problem
	}
}

export interface CommandResult {
	readonly status: number | null
	readonly stdout: string
	readonly stderr: string
	/** The spawn error (`ENOENT` when the program does not exist, `ETIMEDOUT` after the timeout). */
	readonly errorCode?: string
}

/** Runs a program with the given text on its standard input. Replaced by a fake in tests. */
export type CommandRunner = (
	command: string,
	args: readonly string[],
	options: { readonly input?: string; readonly timeoutMs: number },
) => CommandResult

export const runCommand: CommandRunner = (command, args, options) => {
	const result = spawnSync(command, [...args], {
		input: options.input ?? '',
		encoding: 'utf8',
		timeout: options.timeoutMs,
		maxBuffer: 4 * 1024 * 1024,
		windowsHide: true,
	})
	const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code
	return {
		status: result.status,
		stdout: result.stdout ?? '',
		stderr: result.stderr ?? '',
		...(errorCode === undefined ? {} : { errorCode }),
	}
}

/** How long a store gets to answer. A locked store can wait on a password prompt, so this is generous. */
export const OS_STORE_TIMEOUT_MS = 20_000
