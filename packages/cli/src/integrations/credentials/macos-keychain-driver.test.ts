import { describe, expect, it } from 'vitest'

import {
	MAC_MAX_VALUE_BYTES,
	classifyMacOutput,
	createMacKeychainDriver,
} from './macos-keychain-driver.js'
import { type CommandResult, type CommandRunner, OsStoreError } from './os-store.js'

interface Call {
	command: string
	args: readonly string[]
	input: string | undefined
}

function runnerOf(answer: CommandResult | ((call: Call) => CommandResult)) {
	const calls: Call[] = []
	const run: CommandRunner = (command, args, options) => {
		const call = { command, args, input: options.input }
		calls.push(call)
		return typeof answer === 'function' ? answer(call) : answer
	}
	return { run, calls }
}

const ok = (stdout = ''): CommandResult => ({ status: 0, stdout, stderr: '' })
const failed = (status: number, stderr: string): CommandResult => ({ status, stdout: '', stderr })

describe('the macOS Keychain driver', () => {
	it('sends a secret on standard input only, never as an argument', () => {
		const { run, calls } = runnerOf(ok())
		createMacKeychainDriver(run).write('namzu-credentials', 'vault', '{"token":"TOPSECRET"}')
		const call = calls[0] as Call
		expect(call.command).toBe('security')
		expect(call.args).toEqual(['-i'])
		expect(call.args.join(' ')).not.toContain('TOPSECRET')
		expect(call.input).toContain('add-generic-password -U -s namzu-credentials -a vault')
		// The data is hex of the text; nothing of it appears plainly in the input either.
		expect(call.input).toContain(Buffer.from('{"token":"TOPSECRET"}').toString('hex'))
		expect(call.input).not.toContain('TOPSECRET')
		expect(call.input?.endsWith('\n')).toBe(true)
	})

	it('keeps the longest line the command mode takes well in range', () => {
		const text = 'x'.repeat(MAC_MAX_VALUE_BYTES)
		const { run, calls } = runnerOf(ok())
		createMacKeychainDriver(run).write('s', 'a', text)
		expect((calls[0]?.input ?? '').length).toBeLessThan(3000)
	})

	it('reads with -w and trims the final newline', () => {
		const { run, calls } = runnerOf(ok('{"a":1}\n'))
		expect(createMacKeychainDriver(run).read('namzu-credentials', 'vault')).toBe('{"a":1}')
		expect(calls[0]?.args).toEqual([
			'find-generic-password',
			'-s',
			'namzu-credentials',
			'-a',
			'vault',
			'-w',
		])
		expect(calls[0]?.input).toBeUndefined()
	})

	it('reads an absent item as null, by exit code 44 or by its message', () => {
		const driver = (r: CommandResult) => createMacKeychainDriver(runnerOf(r).run)
		expect(driver(failed(44, '')).read('s', 'a')).toBeNull()
		expect(
			driver(
				failed(
					1,
					'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.',
				),
			).read('s', 'a'),
		).toBeNull()
	})

	it('erases quietly when there is nothing to erase', () => {
		const { run, calls } = runnerOf(
			failed(44, 'The specified item could not be found in the keychain.'),
		)
		expect(() => createMacKeychainDriver(run).erase('s', 'a')).not.toThrow()
		expect(calls[0]?.args).toEqual(['delete-generic-password', '-s', 's', '-a', 'a'])
	})

	const problem = (fn: () => unknown) => {
		try {
			fn()
		} catch (error) {
			return error as OsStoreError
		}
		throw new Error('did not throw')
	}

	it('maps a locked keychain, a refusal, a missing command and a timeout to plain sentences', () => {
		const read = (r: CommandResult) =>
			problem(() => createMacKeychainDriver(runnerOf(r).run).read('s', 'a'))
		const locked = read(
			failed(36, 'security: SecKeychainFindGenericPassword: User interaction is not allowed.'),
		)
		expect(locked.problem).toBe('locked')
		expect(locked.message).toBe('macOS Keychain is locked. Unlock it, then try again.')
		expect(read(failed(51, 'User canceled the operation.')).problem).toBe('denied')
		expect(read({ status: null, stdout: '', stderr: '', errorCode: 'ENOENT' }).problem).toBe(
			'not-installed',
		)
		expect(read({ status: null, stdout: '', stderr: '', errorCode: 'ETIMEDOUT' }).problem).toBe(
			'timeout',
		)
		expect(read(failed(9, 'something unexpected')).message).toMatch(/exit code 9/u)
	})

	it('treats an error printed by the command mode as a failed write even when the exit code is 0', () => {
		const { run } = runnerOf({
			status: 0,
			stdout: '',
			stderr:
				'security: SecKeychainItemCreateFromContent (<default>): User interaction is not allowed.',
		})
		expect(problem(() => createMacKeychainDriver(run).write('s', 'a', 'v')).problem).toBe('locked')
	})

	it('ignores harmless output on a successful write', () => {
		const { run } = runnerOf({ status: 0, stdout: 'security> ', stderr: '' })
		expect(() => createMacKeychainDriver(run).write('s', 'a', 'v')).not.toThrow()
	})

	it('maps a value the store refuses as too large', () => {
		expect(classifyMacOutput(1, 'the data is too large')).toBe('too-large')
	})

	it('refuses a name that is not plain, so nothing can be injected into the command line', () => {
		const { run, calls } = runnerOf(ok())
		expect(() => createMacKeychainDriver(run).write('a b', 'x', 'v')).toThrow(OsStoreError)
		expect(() => createMacKeychainDriver(run).read('s', 'a\nb')).toThrow(OsStoreError)
		expect(calls).toEqual([])
	})
})
