import { describe, expect, it } from 'vitest'

import { type CommandResult, type CommandRunner, OsStoreError } from './os-store.js'
import { classifySecretToolOutput, createSecretServiceDriver } from './secret-service-driver.js'

interface Call {
	command: string
	args: readonly string[]
	input: string | undefined
}

function runnerOf(answer: CommandResult) {
	const calls: Call[] = []
	const run: CommandRunner = (command, args, options) => {
		calls.push({ command, args, input: options.input })
		return answer
	}
	return { run, calls }
}

const ok = (stdout = ''): CommandResult => ({ status: 0, stdout, stderr: '' })
const failed = (status: number, stderr: string): CommandResult => ({ status, stdout: '', stderr })

const problem = (fn: () => unknown): OsStoreError => {
	try {
		fn()
	} catch (error) {
		return error as OsStoreError
	}
	throw new Error('did not throw')
}

describe('the Secret Service driver', () => {
	it('sends a secret on standard input only', () => {
		const { run, calls } = runnerOf(ok())
		createSecretServiceDriver(run).write('namzu-credentials', 'vault', 'TOPSECRET')
		const call = calls[0] as Call
		expect(call.command).toBe('secret-tool')
		expect(call.args).toEqual([
			'store',
			'--label=Namzu',
			'service',
			'namzu-credentials',
			'account',
			'vault',
		])
		expect(call.args.join(' ')).not.toContain('TOPSECRET')
		expect(call.input).toBe('TOPSECRET')
	})

	it('reads through lookup and returns the text as it is', () => {
		const { run, calls } = runnerOf(ok('{"a":1}'))
		expect(createSecretServiceDriver(run).read('s', 'a')).toBe('{"a":1}')
		expect(calls[0]?.args).toEqual(['lookup', 'service', 's', 'account', 'a'])
	})

	it('reads no match (exit 1, nothing on standard error) as null', () => {
		expect(createSecretServiceDriver(runnerOf(failed(1, '')).run).read('s', 'a')).toBeNull()
	})

	it('erases quietly when there is nothing to erase', () => {
		const { run, calls } = runnerOf(failed(1, ''))
		expect(() => createSecretServiceDriver(run).erase('s', 'a')).not.toThrow()
		expect(calls[0]?.args).toEqual(['clear', 'service', 's', 'account', 'a'])
	})

	it('says "not installed" when secret-tool does not exist', () => {
		const error = problem(() =>
			createSecretServiceDriver(
				runnerOf({ status: null, stdout: '', stderr: '', errorCode: 'ENOENT' }).run,
			).read('s', 'a'),
		)
		expect(error.problem).toBe('not-installed')
		expect(error.message).toMatch(/secret-tool\) is not installed/u)
	})

	it('says "no bus" for every way a missing session bus or service is reported', () => {
		for (const text of [
			'secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY',
			'secret-tool: Could not connect: No such file or directory',
			'Error calling StartServiceByName for org.freedesktop.secrets: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable',
			'The name org.freedesktop.secrets was not provided by any .service files',
		]) {
			const error = problem(() =>
				createSecretServiceDriver(runnerOf(failed(1, text)).run).write('s', 'a', 'v'),
			)
			expect(error.problem).toBe('no-bus')
			expect(error.message).toMatch(/WSL, over SSH and on servers/u)
		}
	})

	it('maps locked, denied and too large', () => {
		expect(classifySecretToolOutput('Cannot create an item in a locked collection')).toBe('locked')
		expect(classifySecretToolOutput('secret-tool: Access denied')).toBe('denied')
		expect(classifySecretToolOutput('the secret is too large')).toBe('too-large')
		expect(classifySecretToolOutput('something else')).toBe('other')
		const error = problem(() =>
			createSecretServiceDriver(runnerOf(failed(1, 'The prompt was dismissed')).run).write(
				's',
				'a',
				'v',
			),
		)
		expect(error.problem).toBe('denied')
	})

	it('reports an unknown failure from a lookup rather than calling it absent', () => {
		expect(
			problem(() => createSecretServiceDriver(runnerOf(failed(1, 'boom')).run).read('s', 'a'))
				.problem,
		).toBe('other')
	})

	it('refuses a name that is not plain', () => {
		const { run, calls } = runnerOf(ok())
		expect(() => createSecretServiceDriver(run).read('a b', 'x')).toThrow(OsStoreError)
		expect(calls).toEqual([])
	})
})
