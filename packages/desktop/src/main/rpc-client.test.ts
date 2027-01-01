import { execFile, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { createLogger, jsonLinesSink, prettySink } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ENGINE_CODE_SENTENCES, engineFailureText } from '../shared/plain-error.js'
import { type DesktopDiagnosticSink, DesktopDiagnostics, observeDesktopIpc } from './diagnostics.js'
import { ExpectedRuntimeCloseError } from './expected-close.js'
import type { HostLauncher, SpawnSpec } from './host-launcher.js'
import { REQUIRED_EXTENSIONS } from './required-extensions.js'
import { EngineNotAnsweringError, EngineSlowError, RuntimeClient } from './rpc-client.js'
vi.mock('node:child_process', async (importOriginal) => {
	const original = await importOriginal<typeof import('node:child_process')>()
	return { ...original, spawn: vi.fn(original.spawn), execFile: vi.fn(original.execFile) }
})
const nativePlatform = process.platform
const clients: RuntimeClient[] = []
const diagnosticRoots: string[] = []
const fixture = fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))
function client(env = process.env, diagnostics?: DesktopDiagnosticSink) {
	const runtime = new RuntimeClient(
		process.cwd(),
		{
			program: process.execPath,
			args: [fixture],
			env,
		},
		diagnostics,
	)
	clients.push(runtime)
	return runtime
}
afterEach(async () => {
	Object.defineProperty(process, 'platform', { value: nativePlatform })
	vi.useRealTimers()
	vi.mocked(spawn).mockClear()
	vi.mocked(execFile).mockClear()
	await Promise.all(clients.splice(0).map((runtime) => runtime.close()))
	for (const root of diagnosticRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})
it('decodes a response split within UTF-8 and correlates actual process replies', async () => {
	const runtime = client()
	await runtime.start()
	expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
})
it('carries the stable code an engine attached to a failure, and nothing else of its data', async () => {
	const runtime = client()
	await runtime.start()
	const failure = await runtime.request('test/coded').catch((error: unknown) => error)
	expect(failure).toBeInstanceOf(Error)
	expect(engineFailureText(failure)).toBe(ENGINE_CODE_SENTENCES['no-provider'])
	expect((failure as { engineCode?: string }).engineCode).toBe('no-provider')
})
it('reassembles frames from arbitrary chunks, several to a chunk, and keeps an unfinished tail', () => {
	const runtime = client()
	const frames: unknown[] = []
	runtime.on('frame', (frame) => frames.push(frame))
	const consume = (text: string) =>
		(runtime as unknown as { consume(text: string): void }).consume(text)
	const big = JSON.stringify({ jsonrpc: '2.0', method: 'one', params: { data: 'x'.repeat(5000) } })
	const small = JSON.stringify({ jsonrpc: '2.0', method: 'two' })
	const stream = `${big}\n${small}\r\n\n${small.slice(0, 10)}`
	for (let at = 0; at < stream.length; at += 7) consume(stream.slice(at, at + 7))
	expect(frames).toHaveLength(2)
	expect(frames[0]).toMatchObject({ method: 'one' })
	expect(frames[1]).toMatchObject({ method: 'two' })
	consume(`${small.slice(10)}\n`)
	expect(frames).toHaveLength(3)
})
it('rejects all pending callers when the process exits', async () => {
	const runtime = client()
	await runtime.start()
	const pending = expect(runtime.request('test/wait', {}, 0)).rejects.toThrow('connection closed')
	const exit = expect(runtime.request('test/exit')).rejects.toThrow('connection closed')
	await Promise.all([pending, exit])
})
it('finishes shutdown after the owned process has already closed from a signal', async () => {
	const runtime = client()
	await runtime.start()
	await expect(runtime.request('test/signal')).rejects.toThrow('connection closed')
	// Await the actual close completion; an already emitted close event cannot
	// be awaited again. Vitest's timeout catches a genuine stalled shutdown.
	await runtime.close()
	await runtime.close()
})
it('reports malformed protocol output and rejects a pending prompt', async () => {
	const runtime = client()
	await runtime.start()
	await expect(runtime.request('test/malformed')).rejects.toThrow()
	await expect(runtime.request('test/echo')).rejects.toThrow('not connected')
})
it('keeps the review modes the engine advertises, and tells "none" from "no list"', async () => {
	const older = client()
	await older.start()
	expect(older.promptPermissionModes()).toBeUndefined()
	const only = client({ ...process.env, FIXTURE_PERMISSION_MODES: '["bypass"]' })
	await only.start()
	expect(only.promptPermissionModes()).toEqual(['bypass'])
	const closed = client({ ...process.env, FIXTURE_PERMISSION_MODES: '[]' })
	await closed.start()
	expect(closed.promptPermissionModes()).toEqual([])
})
it('fails initialization before exposing an incompatible runtime', async () => {
	await expect(client({ ...process.env, FIXTURE_INCOMPATIBLE: '1' }).start()).rejects.toThrow(
		'Update Namzu',
	)
})

it('persists a handled actual CLI RPC failure without prompt, error payload or credentials', async () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-diagnostics-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const runtime = client(process.env, sink)
	await runtime.start()
	await expect(
		runtime.request('namzu/pals/computer/start', {
			prompt: 'PRIVATE_PROMPT_FIXTURE',
			token: 'PRIVATE_TOKEN_FIXTURE',
		}),
	).rejects.toThrow('local Docker')
	const text = readFileSync(sink.path, 'utf8')
	const failed = text
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
		.find((record) => record.eventName === 'namzu.desktop.cli_request_failed')
	expect(failed.attributes).toMatchObject({
		'namzu.desktop.operation': 'namzu/pals/computer/start',
		'namzu.desktop.request': 2,
		'namzu.desktop.rpcCode': -32603,
		'namzu.desktop.failure.reason': 'docker-engine-or-image-required',
		'namzu.desktop.connection': expect.stringMatching(/^[0-9a-f-]{36}$/),
	})
	for (const privateText of [
		'PRIVATE_PROMPT_FIXTURE',
		'PRIVATE_TOKEN_FIXTURE',
		'SECRET_DIAGNOSTIC_FIXTURE',
		'private prompt payload',
	])
		expect(text).not.toContain(privateText)
	await runtime.close()
	expect(readFileSync(sink.path, 'utf8')).not.toContain('namzu.desktop.cli_transport_failed')
})

it('records an actual successful RPC carrying an error turn outcome without retaining its history', async () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-turn-error-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const runtime = client(process.env, sink)
	await runtime.start()
	expect(
		await runtime.request('session/prompt', { prompt: 'Fail turn with fixture' }),
	).toMatchObject({ stopReason: 'error' })
	const text = readFileSync(sink.path, 'utf8')
	const failed = text
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
		.find((record) => record.eventName === 'namzu.desktop.cli_turn_failed')
	expect(failed.attributes).toMatchObject({
		'namzu.desktop.operation': 'session/prompt',
		'namzu.desktop.request': 2,
		'namzu.desktop.failure.reason': 'turn-failed',
	})
	expect(text).not.toContain('PRIVATE_TURN_HISTORY_FIXTURE')
	expect(text).not.toContain('Fail turn with fixture')
})

/** The next process: it answers the start and writes what breaks the connection, read together. */
function answersAndBreaks(): void {
	const child = Object.assign(new EventEmitter(), {
		pid: 7346,
		exitCode: null as number | null,
		signalCode: null as NodeJS.Signals | null,
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: vi.fn(() => {
			child.exitCode = 0
			child.emit('exit', 0)
			child.emit('close', 0)
			return true
		}),
	})
	child.stdin.once('data', (chunk: Buffer) => {
		const { id } = JSON.parse(chunk.toString())
		const answer = {
			jsonrpc: '2.0',
			id,
			result: { agentInfo: { name: 'namzu' }, extensions: REQUIRED_EXTENSIONS },
		}
		child.stdout.write(`${JSON.stringify(answer)}\nnot a frame\n`)
	})
	child.stdin.once('finish', () => child.kill())
	vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
}

function windowsFixture(diagnostics?: DesktopDiagnosticSink) {
	Object.defineProperty(process, 'platform', { value: 'win32' })
	const child = Object.assign(new EventEmitter(), {
		pid: 7345,
		exitCode: null as number | null,
		signalCode: null as NodeJS.Signals | null,
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: vi.fn(),
	})
	child.stdin.on('data', (chunk: Buffer) => {
		const frame = JSON.parse(chunk.toString())
		child.stdout.write(
			`${JSON.stringify({
				jsonrpc: '2.0',
				id: frame.id,
				result: {
					agentInfo: { name: 'namzu' },
					extensions: [
						'namzu/project/status',
						'namzu/project/trust',
						'namzu/conversations/list',
						'namzu/conversations/history',
						'namzu/providers/status',
						'namzu/providers/select',
						'namzu/jobs/list',
						'namzu/jobs/read',
						'namzu/jobs/stop',
					],
				},
			})}\n`,
		)
	})
	vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
	return {
		child,
		runtime: new RuntimeClient(process.cwd(), { program: 'cmd.exe', args: [] }, diagnostics),
	}
}

it('lets the owned Windows runtime finish its EOF cleanup without tree killing', async () => {
	vi.useFakeTimers()
	const { child, runtime } = windowsFixture()
	await runtime.start()
	const closed = runtime.close()
	child.emit('close', 0)
	await closed
	await vi.advanceTimersByTimeAsync(5_000)
	expect(execFile).not.toHaveBeenCalled()
	expect(child.kill).not.toHaveBeenCalled()
})

it('forces only the live owned Windows tree after EOF grace and permits failure retry', async () => {
	vi.useFakeTimers()
	const { child, runtime } = windowsFixture()
	await runtime.start()
	vi.mocked(execFile).mockImplementationOnce((_file, _args, _options, callback) => {
		callback?.(new Error('access denied'), '', '')
		return child as unknown as ReturnType<typeof execFile>
	})
	const failed = expect(runtime.close()).rejects.toThrow(
		'Namzu couldn’t stop one of its background programs',
	)
	await vi.advanceTimersByTimeAsync(5_000)
	await failed
	expect(execFile).toHaveBeenCalledWith(
		expect.stringContaining('taskkill.exe'),
		['/pid', '7345', '/t', '/f'],
		{ windowsHide: true },
		expect.any(Function),
	)
	expect(child.kill).not.toHaveBeenCalled()
	vi.mocked(execFile).mockImplementationOnce((_file, _args, _options, callback) => {
		child.emit('close', 0)
		callback?.(null, '', '')
		return child as unknown as ReturnType<typeof execFile>
	})
	const retried = runtime.close()
	await vi.advanceTimersByTimeAsync(5_000)
	await retried
	expect(execFile).toHaveBeenCalledTimes(2)
})

it('refuses to target a Windows PID after its owned wrapper has exited', async () => {
	vi.useFakeTimers()
	const { child, runtime } = windowsFixture()
	await runtime.start()
	child.exitCode = 0
	const failed = expect(runtime.close()).rejects.toThrow('part of it kept running')
	await vi.advanceTimersByTimeAsync(5_000)
	await failed
	expect(execFile).not.toHaveBeenCalled()
	child.emit('close', 0)
	await runtime.close()
})

it('retains split UTF-8 runtime diagnostics without replacement characters', async () => {
	const { child, runtime } = windowsFixture()
	await runtime.start()
	const bytes = Buffer.from('Türkçe 🧪')
	child.stderr.emit('data', bytes.subarray(0, 2))
	child.stderr.emit('data', bytes.subarray(2))
	expect((runtime as unknown as { diagnostic: string }).diagnostic).toBe('Türkçe 🧪')
	child.emit('close', 0)
	await runtime.close()
})

it('captures otherwise unreported CLI stderr and transport failures with connection correlation', async () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-stderr-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const { child, runtime } = windowsFixture(sink)
	await runtime.start()
	child.stderr.emit(
		'data',
		Buffer.from('The provider catalogue could not be loaded. PRIVATE_STDERR_FIXTURE\n'),
	)
	child.emit('error', Object.assign(new Error('PRIVATE_ERROR_FIXTURE'), { code: 'ECONNRESET' }))
	const entries = readFileSync(sink.path, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
	const stderr = entries.find((entry) => entry.eventName === 'namzu.desktop.cli_stderr')
	const failed = entries.find((entry) => entry.eventName === 'namzu.desktop.cli_transport_failed')
	expect(stderr.attributes['namzu.desktop.failure.reason']).toBe('model-catalogue-unavailable')
	expect(failed.attributes['namzu.desktop.failure.code']).toBe('ECONNRESET')
	expect(failed.attributes['namzu.desktop.connection']).toBe(
		stderr.attributes['namzu.desktop.connection'],
	)
	expect(readFileSync(sink.path, 'utf8')).not.toContain('PRIVATE_')
	child.emit('close', 1)
	await runtime.close()
})

it('decodes split structured stderr lines, preserves INFO startup and flushes a final warning', async () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-stderr-level-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const { child, runtime } = windowsFixture(sink)
	await runtime.start()
	const line = JSON.stringify({
		timestamp: 1,
		observedTimestamp: 1,
		severityText: 'info',
		severityNumber: 9,
		body: 'ACP protocol server started',
		scope: { name: 'cli' },
		resource: { 'service.name': 'namzu' },
		attributes: { content: 'PRIVATE_STRUCTURED_STDERR' },
	})
	child.stderr.emit('data', Buffer.from(line.slice(0, 25)))
	expect(readFileSync(sink.path, 'utf8')).not.toContain('namzu.desktop.cli_stderr')
	child.stderr.emit(
		'data',
		Buffer.from(
			`${line.slice(25)}\n[2026-10-02T09:00:00.000Z] [INFO] [cli] ACP protocol server started\n`,
		),
	)
	child.stderr.emit('data', Buffer.from('Node runtime warning, PRIVATE_FINAL_STDERR'))
	child.emit('close', 0)
	await runtime.close()
	const text = readFileSync(sink.path, 'utf8')
	const stderr = text
		.trim()
		.split('\n')
		.map((value) => JSON.parse(value))
		.filter((record) => record.eventName === 'namzu.desktop.cli_stderr')
	expect(stderr.map((record) => record.severityText)).toEqual(['info', 'info', 'warn'])
	for (const record of stderr.slice(0, 2))
		expect(record.attributes).not.toHaveProperty('namzu.desktop.failure.reason')
	expect(text).not.toContain('PRIVATE_')
	expect(text).not.toContain('protocol-invalid')
})

it('keeps how long an automatic permission check took, in either log format, and no other text', async () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-check-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const { child, runtime } = windowsFixture(sink)
	await runtime.start()
	// The engine's own sinks write the lines, so a changed format is caught here.
	for (const format of [prettySink, jsonLinesSink]) {
		const output = new PassThrough()
		const log = createLogger({
			sink: format(output),
			level: { current: 'info' },
			resource: { 'service.name': 'namzu-cli' },
			scope: 'cli',
		})
		log.info('auto review check ended', {
			'namzu.auto_review.duration_ms': 38_012,
			'namzu.auto_review.verdict': 'block',
			'namzu.auto_review.cause': 'aborted',
			'namzu.auto_review.model': 'provider/small-model',
			'namzu.auto_review.ready_ms': 5_000,
			'namzu.auto_review.unread': 'PRIVATE_COMMAND',
		})
		child.stderr.emit('data', output.read() as Buffer)
	}
	child.emit('close', 0)
	await runtime.close()
	const text = readFileSync(sink.path, 'utf8')
	const entries = text
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
	const checks = entries.filter((entry) => entry.eventName === 'namzu.desktop.permission_check')
	expect(checks).toHaveLength(2)
	for (const check of checks) {
		expect(check.severityText).toBe('info')
		expect(check.attributes).toMatchObject({
			'namzu.desktop.durationMs': 38_012,
			'namzu.desktop.check.readyMs': 5_000,
			'namzu.desktop.check.verdict': 'block',
			'namzu.desktop.check.cause': 'aborted',
			'namzu.desktop.check.model': 'provider/small-model',
		})
	}
	expect(entries.some((entry) => entry.eventName === 'namzu.desktop.cli_stderr')).toBe(false)
	expect(text).not.toContain('PRIVATE_')
})

it('keeps no model id of a permission check that names a folder or an account', () => {
	const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-check-'))
	diagnosticRoots.push(root)
	const sink = new DesktopDiagnostics(root)
	const kept = ['vendor/model:free', 'accounts/vendor/models/small', 'us.vendor.model-v1:0']
	for (const checkModel of [
		'C:/Users/jane.doe/models/q.gguf',
		'file:///Users/jane.doe/models/q.gguf',
		'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.vendor.model',
		'projects/123456789012/locations/global/endpoints/1',
		...kept,
	])
		sink.record('permission_check', { durationMs: 1, checkModel })
	const models = readFileSync(sink.path, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line).attributes['namzu.desktop.check.model'])
	expect(models).toEqual([undefined, undefined, undefined, undefined, ...kept])
})

it('rejects pending and later polling during explicit owned shutdown without diagnostic failure records', async () => {
	const calls: string[] = []
	const sink: DesktopDiagnosticSink = {
		record: (event) => {
			calls.push(event)
		},
	}
	const runtime = client(process.env, sink)
	await runtime.start()
	const pending = expect(
		observeDesktopIpc(sink, 'palComputer', () => runtime.request('test/wait', {}, 0), 61),
	).rejects.toBeInstanceOf(ExpectedRuntimeCloseError)
	const closed = runtime.close()
	await pending
	await expect(
		runtime.request('namzu/pals/computer/status', { palId: 'private-fixture' }),
	).rejects.toBeInstanceOf(ExpectedRuntimeCloseError)
	await closed
	expect(calls).not.toContain('cli_transport_failed')
	expect(calls).not.toContain('cli_request_failed')
	expect(calls).not.toContain('ipc_failed')
})
it('keeps an unexpected exit diagnostic and ordinary disconnected errors after cleanup', async () => {
	const calls: string[] = []
	const runtime = client(process.env, {
		record: (event) => {
			calls.push(event)
		},
	})
	await runtime.start()
	await expect(runtime.request('test/exit')).rejects.toThrow('connection closed')
	await runtime.close()
	await expect(runtime.request('namzu/pals/computer/status')).rejects.not.toBeInstanceOf(
		ExpectedRuntimeCloseError,
	)
	expect(calls).toContain('cli_transport_failed')
	expect(calls.filter((event) => event === 'cli_request_failed')).toHaveLength(2)
})
it('offers host terminals only when the host answers every terminal method', async () => {
	const without = client()
	await without.start()
	expect(without.supportsTerminals()).toBe(false)
	const withTerminals = client({ ...process.env, FIXTURE_TERMINALS: '1' })
	await withTerminals.start()
	expect(withTerminals.supportsTerminals()).toBe(true)
	expect(withTerminals.supportsOrderedTerminalOutput()).toBe(false)
	const ordered = client({
		...process.env,
		FIXTURE_TERMINALS: '1',
		FIXTURE_ORDERED_OUTPUT: '1',
	})
	await ordered.start()
	expect(ordered.supportsOrderedTerminalOutput()).toBe(true)
	expect(ordered.supportsTerminalConsoleClose()).toBe(false)
	const closing = client({ ...process.env, FIXTURE_TERMINALS: '1', FIXTURE_CLOSE_CONSOLE: '1' })
	await closing.start()
	expect(closing.supportsTerminalConsoleClose()).toBe(true)
})

describe('what the host is told about the app', () => {
	async function initializeParams(clientVersion?: string) {
		const root = mkdtempSync(join(tmpdir(), 'namzu-client-version-'))
		diagnosticRoots.push(root)
		const log = join(root, 'requests.ndjson')
		const runtime = new RuntimeClient(process.cwd(), {
			program: process.execPath,
			args: [fixture],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log },
			...(clientVersion ? { clientVersion } : {}),
		})
		clients.push(runtime)
		await runtime.start()
		const lines = readFileSync(log, 'utf8').trim().split('\n')
		return lines.map((line) => JSON.parse(line)).find(({ method }) => method === 'initialize')
			?.params
	}

	it("sends the app's own version as the client version", async () => {
		expect(await initializeParams('7.8.9')).toMatchObject({
			clientInfo: { name: 'namzu-desktop', version: '7.8.9' },
		})
	})

	it('sends no version rather than an invented one when the app gave none', async () => {
		const params = await initializeParams()
		expect(params.clientInfo).toEqual({ name: 'namzu-desktop' })
	})

	it('has no version literal in the client, and the host command takes the version from the app', () => {
		const client = readFileSync(new URL('./rpc-client.ts', import.meta.url), 'utf8')
		expect(client).not.toMatch(/clientInfo:\s*\{[^}]*version:\s*['"`]/u)
		expect(client).not.toMatch(/version:\s*['"`]\d+\.\d+\.\d+/u)
		const main = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
		expect(main).toContain('clientVersion: app.getVersion()')
	})
})

describe('the conversation an engine tells while it starts', () => {
	const history = (text: string) => ({ messages: [{ role: 'user', text }], partial: false })
	const named = () =>
		vi.mocked(spawn).mock.calls.map((call) => call[2]?.env?.NAMZU_FIRST_READ ?? null)

	it('hears the named one once, and neither another nor one told by a woken engine', async () => {
		const runtime = client({
			...process.env,
			FIXTURE_FIRST_READ: JSON.stringify([
				{ sessionId: 'another', history: history('not asked for') },
				{ history: history('asked for') },
				{ history: history('told again') },
			]),
		})
		const frames: unknown[] = []
		runtime.on('frame', (frame) => frames.push(frame))
		const told: unknown[] = []
		await runtime.start({ sessionId: 'named', tell: (value) => told.push(value) })
		expect(told).toEqual([history('asked for')])
		expect(await runtime.sleep()).toBe(true)
		await runtime.request('test/echo')
		expect(named()).toEqual(['named', null])
		expect(told).toHaveLength(1)
		// Nobody else hears of it: it is about nothing the engine did.
		expect(frames).toEqual([])
	})

	it('hears it of the second try when the first engine could not start', async () => {
		const env = { ...process.env, FIXTURE_FIRST_READ: JSON.stringify([{ history: history('it') }]) }
		const launcher: HostLauncher = {
			async start(attempt) {
				await attempt({ program: 'namzu-no-such-program', args: [] }, { retryable: true }).catch(
					() => undefined,
				)
				await attempt({ program: process.execPath, args: [fixture], env }, { retryable: false })
				return { exited: () => undefined }
			},
		}
		const runtime = new RuntimeClient(process.cwd(), { program: 'unused', args: [], launcher })
		clients.push(runtime)
		const told: unknown[] = []
		await runtime.start({ sessionId: 'named', tell: (value) => told.push(value) })
		expect(named()).toEqual(['named', 'named'])
		expect(told).toEqual([history('it')])
	})
})

describe('starting through a launcher that chooses the engine', () => {
	/** A launcher that tries the first specification, and the second once if the first fails. */
	function launching(specs: SpawnSpec[]) {
		const record = { attempts: [] as boolean[], faults: [] as boolean[], exits: [] as boolean[] }
		const launcher: HostLauncher = {
			async start(attempt, isFault) {
				for (let index = 0; ; index++) {
					const retryable = index === 0 && specs.length > 1
					record.attempts.push(retryable)
					try {
						await attempt(specs[index] as SpawnSpec, { retryable })
						break
					} catch (error) {
						const fault = isFault(error)
						record.faults.push(fault)
						if (!fault || index + 1 >= specs.length) throw error
					}
				}
				return { exited: (unexpected) => record.exits.push(unexpected) }
			},
		}
		return { launcher, record }
	}
	const good: SpawnSpec = { program: process.execPath, args: [fixture], env: process.env }
	const incompatible: SpawnSpec = {
		program: process.execPath,
		args: [fixture],
		env: { ...process.env, FIXTURE_INCOMPATIBLE: '1' },
	}
	const missing: SpawnSpec = { program: 'namzu-no-such-program', args: [] }
	function launched(specs: SpawnSpec[], cwd = process.cwd()) {
		const { launcher, record } = launching(specs)
		const runtime = new RuntimeClient(cwd, { program: 'unused', args: [], launcher })
		clients.push(runtime)
		const closed: Error[] = []
		runtime.on('closed', (error: Error) => closed.push(error))
		return { runtime, record, closed }
	}

	it('lays the command’s environment transform over whatever engine the launcher chose', async () => {
		const { launcher } = launching([good])
		const runtime = new RuntimeClient(process.cwd(), {
			program: 'unused',
			args: [],
			launcher,
			extraEnv: { FROM_EXTRA: '1' },
			transformEnv: (env) => ({ ...env, FROM_TRANSFORM: env.FROM_EXTRA ?? 'missing' }),
		})
		clients.push(runtime)
		await runtime.start()
		const env = vi.mocked(spawn).mock.calls.at(-1)?.[2]?.env
		expect(env?.FROM_TRANSFORM).toBe('1')
	})

	it('starts no engine when it is closed while its environment is being made', async () => {
		let made = (_env: NodeJS.ProcessEnv) => {}
		const runtime = new RuntimeClient(process.cwd(), {
			...good,
			transformEnv: () =>
				new Promise((resolve) => {
					made = resolve
				}),
		})
		clients.push(runtime)
		const before = vi.mocked(spawn).mock.calls.length
		const started = runtime.start()
		await runtime.close()
		made(process.env)
		await expect(started).rejects.toThrow()
		expect(vi.mocked(spawn).mock.calls.length).toBe(before)
	})

	it('starts no engine before the command is ready, and none at all once closed', async () => {
		const start = (ready: Promise<void>) => {
			const { launcher } = launching([good])
			const runtime = new RuntimeClient(process.cwd(), {
				program: 'unused',
				args: [],
				launcher,
				ready,
			})
			clients.push(runtime)
			return runtime
		}
		const spawned = () => vi.mocked(spawn).mock.calls.length
		const before = spawned()
		let ready = () => {}
		const waits = new Promise<void>((resolve) => {
			ready = resolve
		})
		const kept = start(waits)
		const closed = start(waits)
		const starts = Promise.allSettled([kept.start(), closed.start()])
		await closed.close()
		expect(spawned()).toBe(before)
		ready()
		expect((await starts).map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
		expect(spawned()).toBe(before + 1)
	})

	it('starts on the specification the launcher gives, not on the command’s own', async () => {
		const { runtime, record, closed } = launched([good])
		await runtime.start()
		expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
		expect(record.attempts).toEqual([false])
		expect(closed).toEqual([])
	})

	it('tries once more when a fetched engine lacks a required method, and nobody hears of the first failure', async () => {
		const { runtime, record, closed } = launched([incompatible, good])
		await runtime.start()
		expect(record.attempts).toEqual([true, false])
		expect(record.faults).toEqual([true])
		// The failed attempt's connection closing is held back: the start ended well.
		expect(closed).toEqual([])
		expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
	})

	it('tries once more when the program cannot be started at all', async () => {
		const { runtime, record, closed } = launched([missing, good])
		await runtime.start()
		expect(record.attempts).toEqual([true, false])
		expect(closed).toEqual([])
		expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
	})

	it('starts the second attempt only once the first one’s process has ended', async () => {
		const { spawn: real } =
			await vi.importActual<typeof import('node:child_process')>('node:child_process')
		const children: ReturnType<typeof spawn>[] = []
		const othersOver: boolean[] = []
		const watching = ((...args: Parameters<typeof spawn>) => {
			othersOver.push(children.every((c) => c.exitCode !== null || c.signalCode !== null))
			const child = real(...args)
			children.push(child)
			return child
		}) as typeof spawn
		vi.mocked(spawn).mockImplementationOnce(watching).mockImplementationOnce(watching)
		const { runtime } = launched([incompatible, good])

		await runtime.start()

		expect(othersOver).toEqual([true, true])
	})

	it('tries once more when the engine answers and breaks in the same read', async () => {
		answersAndBreaks()
		const { runtime, record, closed } = launched([good, good])

		await runtime.start()

		expect(record.attempts).toEqual([true, false])
		expect(closed).toEqual([])
		expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
	})

	it('starts nothing more once closed between two attempts, and the close waits for the first', async () => {
		const { spawn: real } =
			await vi.importActual<typeof import('node:child_process')>('node:child_process')
		const children: ReturnType<typeof spawn>[] = []
		vi.mocked(spawn).mockImplementationOnce(((...args: Parameters<typeof spawn>) => {
			const child = real(...args)
			children.push(child)
			return child
		}) as typeof spawn)
		let closedWhenOver: Promise<boolean> | undefined
		const launcher: HostLauncher = {
			async start(attempt) {
				await attempt(incompatible, { retryable: true }).catch(() => undefined)
				const second = attempt(good, { retryable: false })
				// The first process has been told to end and this call is waiting for it.
				closedWhenOver = runtime
					.close()
					.then(() => children.every((c) => c.exitCode !== null || c.signalCode !== null))
				await second
				return { exited: () => {} }
			},
		}
		const runtime = new RuntimeClient(process.cwd(), { program: 'unused', args: [], launcher })
		clients.push(runtime)

		await expect(runtime.start()).rejects.toBeInstanceOf(ExpectedRuntimeCloseError)

		expect(await closedWhenOver).toBe(true)
		expect(spawn).toHaveBeenCalledTimes(1)
	})

	it('ignores everything a discarded attempt’s process still does', async () => {
		const { runtime, record } = launched([incompatible, good])
		await runtime.start()
		await runtime.close()
		// Only the live host's end is reported, and it was asked for.
		expect(record.exits).toEqual([false])
	})

	it('says so once, as it always did, when the last attempt fails too', async () => {
		const { runtime, closed } = launched([incompatible, incompatible])
		await expect(runtime.start()).rejects.toThrow('Update Namzu')
		expect(closed).toHaveLength(1)
	})

	it('says so once when a start with nothing to go back to fails', async () => {
		const { runtime, closed, record } = launched([incompatible])
		await expect(runtime.start()).rejects.toThrow('Update Namzu')
		expect(record.attempts).toEqual([false])
		expect(closed).toHaveLength(1)
	})

	it('does not call it the engine’s fault when the project folder is gone', async () => {
		const gone = join(tmpdir(), 'namzu-no-such-project-folder')
		const { runtime, record, closed } = launched([good, good], gone)
		await expect(runtime.start()).rejects.toThrow()
		expect(record.faults).toEqual([false])
		expect(record.attempts).toEqual([true])
		expect(closed).toHaveLength(1)
	})

	it('reports a host that ends by itself as unexpected, and one the app closed as expected', async () => {
		const own = launched([good])
		await own.runtime.start()
		await expect(own.runtime.request('test/exit')).rejects.toThrow('connection closed')
		await vi.waitFor(() => expect(own.record.exits).toEqual([true]))
		const asked = launched([good])
		await asked.runtime.start()
		await asked.runtime.close()
		expect(asked.record.exits).toEqual([false])
	})
})

describe('a host that exits at once', () => {
	function exiting(diagnostics?: DesktopDiagnosticSink) {
		const runtime = new RuntimeClient(
			process.cwd(),
			{
				program: process.execPath,
				args: [
					'-e',
					"process.stderr.write('boom while loading C:\\\\Users\\\\secret-person\\\\app\\\\x.js\\n');process.exit(1)",
				],
			},
			diagnostics,
		)
		clients.push(runtime)
		return runtime
	}

	it('names the exit code and the last thing it wrote in the closed error and the failed initialize', async () => {
		const runtime = exiting()
		const closed = new Promise<Error>((resolve) => runtime.once('closed', resolve))
		const failure = await runtime.start().catch((error: unknown) => error)
		const error = await closed
		for (const message of [(failure as Error).message, error.message]) {
			expect(message).toContain('exited with code 1')
			expect(message).toContain('boom')
			expect(message).not.toContain('secret-person')
			// Still the one phrase the failure classifier reads as a dropped connection.
			expect(message).toMatch(/connection.*closed/i)
		}
	})

	it('records the exit code and a scrubbed tail on cli_closed', async () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-desktop-rpc-exit-'))
		diagnosticRoots.push(root)
		const sink = new DesktopDiagnostics(root)
		const runtime = exiting(sink)
		await runtime.start().catch(() => undefined)
		const closed = readFileSync(sink.path, 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line))
			.find((record) => record.eventName === 'namzu.desktop.cli_closed')
		expect(closed.attributes['namzu.desktop.exitCode']).toBe(1)
		const detail = closed.attributes['namzu.desktop.detail'] as string
		expect(detail).toContain('boom')
		expect(detail).not.toContain('secret-person')
	})
})

describe('a request the engine takes long to answer', () => {
	/** A client with a stand-in process, so the clock is the only thing that moves. */
	function silent() {
		vi.useFakeTimers()
		const runtime = client()
		Object.assign(runtime as unknown as Record<string, unknown>, {
			child: { stdin: { write: vi.fn() } },
		})
		const events: string[] = []
		let alive: boolean | undefined
		runtime.on('request-slow', () => events.push('slow'))
		runtime.on('request-recovered', () => events.push('recovered'))
		runtime.on('request-timeout', (detail: { alive: boolean }) => {
			events.push('timeout')
			alive = detail.alive
		})
		const consume = (text: string) =>
			(runtime as unknown as { consume(text: string): void }).consume(text)
		return { runtime, events, consume, alive: () => alive }
	}
	it('is quiet at first: slow, not failed, and an answer that arrives then still counts', async () => {
		const { runtime, events, consume } = silent()
		const reply = runtime.request('namzu/config/get')
		await vi.advanceTimersByTimeAsync(30_000)
		expect(events).toEqual(['slow'])
		consume(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } })}\n`)
		await expect(reply).resolves.toEqual({ ok: true })
		expect(events).toEqual(['slow', 'recovered'])
	})
	it('says the engine is not answering only when it stayed silent the whole wait', async () => {
		const { runtime, events, alive } = silent()
		const reply = runtime.request('namzu/config/set', {})
		const failed = expect(reply).rejects.toBeInstanceOf(EngineNotAnsweringError)
		await vi.advanceTimersByTimeAsync(120_000)
		await failed
		expect(events).toEqual(['slow', 'timeout'])
		expect(alive()).toBe(false)
		await expect(reply).rejects.toThrow('reconnecting')
	})
	it('calls it slow, not gone, when the engine kept talking about other things', async () => {
		const { runtime, consume, alive } = silent()
		const reply = runtime.request('namzu/config/set', {})
		const failed = expect(reply).rejects.toBeInstanceOf(EngineSlowError)
		await vi.advanceTimersByTimeAsync(40_000)
		consume(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} })}\n`)
		await vi.advanceTimersByTimeAsync(80_000)
		await failed
		expect(alive()).toBe(true)
	})
	it('keeps a short limit a caller chose as the only limit, with no slow stage', async () => {
		const { runtime, events, alive } = silent()
		const reply = runtime.request('namzu/jobs/list', {}, 8_000)
		const failed = expect(reply).rejects.toBeInstanceOf(EngineSlowError)
		await vi.advanceTimersByTimeAsync(8_000)
		await failed
		expect(events).toEqual(['timeout'])
		// A short limit never restarts the engine: a quiet engine may be busy on one slow step.
		expect(alive()).toBe(true)
	})
	it('takes the quiet notice away when the connection closes while a request is slow', async () => {
		const { runtime, events } = silent()
		runtime.request('namzu/config/get').catch(() => undefined)
		await vi.advanceTimersByTimeAsync(30_000)
		await runtime.close()
		expect(events).toEqual(['slow', 'recovered'])
	})
	it('has a turn with no limit wait as long as it takes', async () => {
		const { runtime, events } = silent()
		runtime.request('session/prompt', {}, 0).catch(() => undefined)
		await vi.advanceTimersByTimeAsync(600_000)
		expect(events).toEqual([])
	})
})
describe('an engine put to sleep', () => {
	const alive = (pid: number) => {
		try {
			process.kill(pid, 0)
			return true
		} catch {
			return false
		}
	}
	it('stops its process without telling anyone it closed, and starts again for the next request', async () => {
		const runtime = client()
		const closed = vi.fn()
		runtime.on('closed', closed)
		await runtime.start()
		const first = (await runtime.request('test/pid')) as number
		expect(await runtime.sleep()).toBe(true)
		expect(runtime.isSleeping()).toBe(true)
		expect(alive(first)).toBe(false)
		expect(closed).not.toHaveBeenCalled()
		const second = (await runtime.request('test/pid')) as number
		expect(second).not.toBe(first)
		expect(alive(second)).toBe(true)
		expect(runtime.isSleeping()).toBe(false)
		expect(closed).not.toHaveBeenCalled()
		expect(await runtime.request('test/echo')).toBe('Türkçe 🧪')
	})
	it('runs the wake step before the request that woke it, and that step does not wait for itself', async () => {
		const runtime = client()
		const order: string[] = []
		runtime.onWake(async () => {
			order.push('wake')
			await runtime.request('test/echo')
			order.push('wake done')
		})
		await runtime.start()
		await runtime.sleep()
		const first = runtime.request('test/pid').then(() => order.push('first'))
		const second = runtime.request('test/pid').then(() => order.push('second'))
		await Promise.all([first, second])
		expect(order.slice(0, 2)).toEqual(['wake', 'wake done'])
		expect(order.slice(2).sort()).toEqual(['first', 'second'])
	})
	it('is refused while a request is open, so nothing in flight is cut off', async () => {
		const runtime = client()
		await runtime.start()
		const open = runtime.request('test/wait', {}, 0).catch(() => undefined)
		expect(await runtime.sleep()).toBe(false)
		expect(runtime.isSleeping()).toBe(false)
		expect(runtime.pendingCount()).toBe(1)
		await runtime.close()
		await open
	})
	it('starts nothing when closed while a wake waits for the old process', async () => {
		const runtime = client()
		await runtime.start()
		const asleep = runtime.sleep()
		const woken = runtime.request('test/pid').then(
			() => 'answered',
			() => 'refused',
		)

		await Promise.all([asleep, runtime.close()])

		expect(await woken).toBe('refused')
		expect(spawn).toHaveBeenCalledTimes(1)
	})
	it('says once that a woken engine which answers and breaks at once is gone', async () => {
		const runtime = client()
		const closed = vi.fn()
		runtime.on('closed', closed)
		await runtime.start()
		await runtime.sleep()
		answersAndBreaks()

		await expect(runtime.request('test/pid')).rejects.toThrow('connection closed')

		expect(closed).toHaveBeenCalledTimes(1)
	})
	it('stays down when it is closed while asleep', async () => {
		const runtime = client()
		await runtime.start()
		await runtime.sleep()
		await runtime.close()
		expect(runtime.isSleeping()).toBe(false)
		await expect(runtime.request('test/pid')).rejects.toBeInstanceOf(ExpectedRuntimeCloseError)
	})
	it('tells everyone it closed when it cannot be woken', async () => {
		const runtime = client()
		await runtime.start()
		await runtime.sleep()
		const closed = vi.fn()
		runtime.on('closed', closed)
		;(runtime as unknown as { command: { program: string } }).command.program = join(
			tmpdir(),
			'namzu-no-such-engine-program',
		)
		await expect(runtime.request('test/pid')).rejects.toThrow()
		expect(closed).toHaveBeenCalledTimes(1)
		expect(runtime.isSleeping()).toBe(false)
	})
	it('counts what the person does as use, and passive background reads as none', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			const runtime = client()
			await runtime.start()
			const started = runtime.lastActivityAt()
			vi.setSystemTime(Date.now() + 120_000)
			await runtime.request('namzu/jobs/list', { sessionId: 'x' })
			expect(runtime.lastActivityAt()).toBe(started)
			await runtime.request('test/pid')
			expect(runtime.lastActivityAt()).toBeGreaterThan(started + 100_000)
		} finally {
			vi.useRealTimers()
		}
	})
})
