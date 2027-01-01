import { spawn } from 'node:child_process'
import {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	truncateSync,
	writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
	DiskSessionLog,
	SESSION_CHILD_ENV,
	createAssistantMessage,
	createUserMessage,
	generateMessageId,
	generateTurnId,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	closeSessions,
	conversationLogPath,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import {
	FIRST_READ_MAX_BYTES,
	FIRST_READ_NOTIFICATION,
	FIRST_READ_VARIABLE,
	tellFirstRead,
} from '../desktop-first-read.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-first-read-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.spyOn(process, 'cwd').mockReturnValue(cwd)
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

function host(trusted = true) {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const extensions = createDesktopHostExtensions(runtime, cwd)
	if (trusted) extensions['namzu/project/trust']({ confirmed: true, cwd })
	return {
		history: (sessionId: string) => extensions['namzu/conversations/history']({ sessionId }),
		close: () => runtime.close(),
	}
}

/** A saved conversation, and a way to add an answered message to its log. */
async function saved() {
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const file = conversationLogPath(state, sessionId)
	closeSessions(state)
	const say = async (question: string, answer: string) => {
		const log = DiskSessionLog.at(state.paths, { sessionId })
		const lease = await log.claim({ holder: 'test:first-read', ttlMs: 30_000 })
		if (!lease) throw new Error('Expected fixture writer')
		const turnId = generateTurnId()
		const userMessageId = generateMessageId()
		await log.beginTurn(lease, {
			turnId,
			userMessageId,
			config: { model: 'fixture', timeoutMs: 0, tokenBudget: 0 },
		})
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId: userMessageId,
			role: 'user',
			content: createUserMessage(question),
		})
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId: generateMessageId(),
			role: 'assistant',
			content: createAssistantMessage(answer),
		})
		await log.append(lease, {
			type: 'turn_completed',
			turnId,
			result: answer,
			stopReason: 'end_turn',
			settlement: {
				status: 'completed',
				iterations: 1,
				usage: {
					promptTokens: 0,
					completionTokens: 0,
					totalTokens: 0,
					cachedTokens: 0,
					cacheWriteTokens: 0,
				},
				cost: { totalCost: 0, cacheDiscount: 0, unpricedTokens: 0 },
				durationMs: 1,
				resultSource: 'model',
				abandonedTaskIds: [],
				abandonedJobIds: [],
			},
		})
		await log.release(lease)
	}
	await say('Which folder is it?', 'The one on screen.')
	return { sessionId, file, say }
}

/** What a starting engine writes to the app. */
async function told(
	id: string,
	{ args = ['acp', '--desktop'], insideSession = false } = {},
): Promise<string> {
	const out = new PassThrough()
	await tellFirstRead(
		id,
		[process.execPath, 'bin.js', ...args],
		process.env,
		out,
		() => insideSession,
	)
	out.end()
	let text = ''
	for await (const chunk of out) text += chunk
	return text
}
const words = (history: unknown) =>
	(history as { messages: { text: string }[] }).messages.map((message) => message.text)

describe('the conversation on screen, told by a starting engine', () => {
	it('tells in one line what the history answers later', async () => {
		const { history, close } = host()
		const { sessionId, say } = await saved()
		const text = await told(sessionId)
		expect(text.endsWith('\n')).toBe(true)
		expect(text.trim().split('\n')).toHaveLength(1)
		const line = JSON.parse(text)
		expect(line).toMatchObject({ jsonrpc: '2.0', method: FIRST_READ_NOTIFICATION })
		expect(line.params.sessionId).toBe(sessionId)
		expect(line.params.history).toEqual(JSON.parse(JSON.stringify(await history(sessionId))))
		// What is written meanwhile is in that answer.
		await say('And now?', 'Another one.')
		expect(words(line.params.history)).toEqual(['Which folder is it?', 'The one on screen.'])
		expect(words(await history(sessionId))).toEqual([
			'Which folder is it?',
			'The one on screen.',
			'And now?',
			'Another one.',
		])
		await close()
	})

	it('leaves out a last line that is half written, and the log as it is', async () => {
		const { close } = host()
		const { sessionId, file } = await saved()
		appendFileSync(file, '{"type":"message","ro')
		const before = readFileSync(file)
		expect(words(JSON.parse(await told(sessionId)).params.history)).toEqual([
			'Which folder is it?',
			'The one on screen.',
		])
		expect(readFileSync(file)).toEqual(before)
		await close()
	})

	it('says nothing where it cannot or may not tell', async () => {
		const { close } = host()
		const { sessionId, file } = await saved()
		const silent = async (...args: Parameters<typeof told>) => expect(await told(...args)).toBe('')
		await silent('no conversation')
		await silent('0195f0a0-0000-7000-8000-000000000000')
		await silent(sessionId, { args: ['acp'] })
		await silent(sessionId, { args: ['exec', '--desktop'] })
		await silent(sessionId, { insideSession: true })
		// Longer than is read before the engine answers.
		const { size } = statSync(file)
		truncateSync(file, FIRST_READ_MAX_BYTES + 1)
		await silent(sessionId)
		truncateSync(file, size)
		expect(await told(sessionId)).not.toBe('')
		// So is what is read beside the log, and only that.
		const folder = file.replace(/\.jsonl$/u, '')
		const beside = (...path: string[]) => {
			const name = join(folder, ...path)
			mkdirSync(dirname(name), { recursive: true })
			writeFileSync(name, '')
			truncateSync(name, FIRST_READ_MAX_BYTES)
			return name
		}
		beside('tool-results', 'bash-of-a-command-stdout.txt')
		expect(await told(sessionId)).not.toBe('')
		for (const name of [
			beside('tool-results', `${'a'.repeat(64)}.txt`),
			beside('subagents', 'child', 'subagents', 'grandchild.jsonl'),
		]) {
			await silent(sessionId)
			rmSync(name)
		}
		expect(await told(sessionId)).not.toBe('')
		writeFileSync(file, 'not a log\n{"neither":"this"}\n')
		await silent(sessionId)
		rmSync(file)
		await silent(sessionId)
		await close()
	})

	it('says nothing of a folder that is not trusted', async () => {
		const { close } = host(false)
		const { sessionId } = await saved()
		expect(await told(sessionId)).toBe('')
		await close()
	})

	it('goes on when nobody reads any more', async () => {
		const { close } = host()
		const { sessionId } = await saved()
		const gone = new Writable({
			write: (_chunk, _encoding, done) =>
				done(Object.assign(new Error('EPIPE'), { code: 'EPIPE' })),
		})
		// Without a listener the error of the stream would end this process.
		const closed = new Promise((resolve) => gone.on('close', resolve))
		await tellFirstRead(
			sessionId,
			[process.execPath, 'bin.js', 'acp', '--desktop'],
			process.env,
			gone,
			() => false,
		)
		await closed
		await close()
	})
})

describe('the engine as a process of its own', () => {
	const entry = fileURLToPath(new URL('../../bin.ts', import.meta.url))
	const tsx = createRequire(import.meta.url).resolve('tsx')
	const start = (id: string) => {
		const env: NodeJS.ProcessEnv = { ...process.env, [FIRST_READ_VARIABLE]: id }
		// These tests may themselves be run by a session, whose processes start no engine.
		Reflect.deleteProperty(env, SESSION_CHILD_ENV)
		// Says, as it ends, whether what it starts would take the name over.
		const watch = `process.on('exit', () => process.stderr.write('left: ' + (process.env.${FIRST_READ_VARIABLE} ?? 'nothing') + '\\n'))`
		return spawn(
			process.execPath,
			[
				'--import',
				`data:text/javascript,${encodeURIComponent(watch)}`,
				'--import',
				tsx,
				entry,
				'acp',
				'--desktop',
			],
			{
				cwd,
				env,
				stdio: ['pipe', 'pipe', 'pipe'],
			},
		)
	}
	const ended = (engine: ReturnType<typeof start>) =>
		new Promise<{ code: number | null; said: string }>((resolve) => {
			let said = ''
			engine.stderr.on('data', (chunk) => {
				said += chunk
			})
			engine.on('close', (code) => resolve({ code, said }))
		})
	// Each starts the whole program from its sources.
	const slow = 60_000

	it(
		'tells it before it answers anything, and ends when its input does',
		async () => {
			const { close } = host()
			const { sessionId, say } = await saved()
			const engine = start(sessionId)
			const over = ended(engine)
			const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]()
			const next = async () => JSON.parse((await lines.next()).value as string)
			engine.stdin.write(
				`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, capabilities: ['permission'] } })}\n`,
			)
			const first = await next()
			expect(first).toMatchObject({ method: FIRST_READ_NOTIFICATION, params: { sessionId } })
			expect((await next()).id).toBe(1)
			await say('And now?', 'Another one.')
			engine.stdin.write(
				`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'namzu/conversations/history', params: { sessionId } })}\n`,
			)
			let answer = await next()
			while (answer.id !== 2) answer = await next()
			expect(answer.error).toBeUndefined()
			expect(words(answer.result)).toEqual([
				...words(first.params.history),
				'And now?',
				'Another one.',
			])
			engine.stdin.end()
			const { code, said } = await over
			expect(code).toBe(0)
			expect(said).toContain('left: nothing')
			await close()
		},
		slow,
	)

	it(
		'ends quietly when its input is closed at once, and when nobody reads its output',
		async () => {
			const { close } = host()
			const { sessionId } = await saved()
			const unasked = start(sessionId)
			unasked.stdout.resume()
			unasked.stdin.end()
			expect((await ended(unasked)).code).toBe(0)
			const unread = start(sessionId)
			unread.stdout.destroy()
			unread.stdin.end()
			const { said } = await ended(unread)
			expect(said).not.toMatch(/EPIPE|Uncaught|Unhandled|unexpected problem/u)
			await close()
		},
		slow,
	)
})
