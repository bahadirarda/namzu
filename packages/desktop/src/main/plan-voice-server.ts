import { type ChildProcessByStdio, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { subscriptionAccountScope } from '@namzu/sdk'
import {
	BAR_VOICE_MESSAGES as messages,
	planAllowanceMessage,
	refusalReset,
} from '../shared/control-bar-voice.js'
import { planLanguage, planLanguages } from '../shared/plan-voice-language.js'
import { agentName, liveIdentity } from './brand.js'
import { defaultTerminalEnvDeps, findProgram } from './terminal-env.js'

const OPEN_TIMEOUT_MS = 15_000
const KILL_TIMEOUT_MS = 500
const MAX_FRAME_CHARS = 512 * 1024
const MAX_SDP_CHARS = 128 * 1024
const MAX_TRANSCRIPT_CHARS = 4000
function transcriptionPrompt(value: unknown, canReply: boolean) {
	const language = planLanguage(value)
	const hint =
		language === 'auto'
			? 'Use the language spoken.'
			: language === 'tr'
				? 'Expect conversational Turkish (Türkçe, tr-TR), including informal speech and English app names. Use Turkish Latin letters ç, ğ, ı, İ, ö, ş, ü for Turkish. Preserve names and numbers. If the speaker clearly switches languages, follow them.'
				: `Expect ${planLanguages[language]}. Follow the language actually spoken, including when it changes.`
	const behavior = canReply
		? `Transcribe the user verbatim without translating. Answer spoken conversation and questions directly in the language spoken, including questions about software. Use a single natural plain-text sentence under 140 characters. When the user explicitly asks to inspect or operate a device, draw an annotation or stop a task, the host handles that utterance separately. Transcribe standalone stop requests without answering. If asked whether you can see or use the computer, say that access is checked when they ask for a specific task. If asked to type, erase text or press keys in a terminal, say that ${agentName()} cannot send keyboard input there. Do not claim or deny device access, narrate an action, use tools or delegate. Ask for a target if unclear. Keep silence silent.`
		: 'You are a dictation input. Transcribe speech verbatim. Do not translate, answer, delegate, act or use tools. Keep silence silent.'
	return canReply ? `${liveIdentity()} ${hint} ${behavior}` : `${hint} ${behavior}`
}
const PAID_PLANS = new Set([
	'go',
	'plus',
	'pro',
	'prolite',
	'promax',
	'team',
	'self_serve_business_prolite',
	'self_serve_business_usage_based',
	'business',
	'ent26',
	'hc_consumption',
	'law',
	'finserv',
	'enterprise_cbp_automation',
	'enterprise_cbp_usage_based',
	'enterprise',
	'edu',
	'edu_plus',
	'edu_pro',
	'sci',
	'sci_plus',
])

type Child = ChildProcessByStdio<Writable, Readable, null>

class PlanVoiceError extends Error {}

/** What a text of the service says when the allowance is what stopped it; nothing otherwise. */
function allowanceIn(text: unknown): string | undefined {
	return typeof text === 'string' && text.includes('usage_limit_reached')
		? planAllowanceMessage(refusalReset(text))
		: undefined
}

interface Host {
	/** `lost`: the connection went, and a new session may take over. Otherwise the service ended it. */
	failed(message: string, lost: boolean): void
	event(method: string, params: Record<string, unknown>): void
	reply?(text: string): void
	/** A finished sentence of the person arrived and is held back for now. */
	held?(): void
	/** Told the sign-in this voice runs under. Answers what it is to be told of earlier sessions. */
	recall?(account: string | undefined): string | undefined
}

interface Pending<T> {
	resolve(value: T): void
	reject(error: Error): void
}

interface Run {
	child: Child
	thread?: string
	interruption?: { turn: string; deadline: NodeJS.Timeout; final?: string }
	sequence: number
	request?: Pending<unknown> & { id: number }
	answer?: Pending<string>
	open: boolean
	error?: PlanVoiceError
	deadline: NodeJS.Timeout
}

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

function isSdp(value: unknown): value is string {
	return typeof value === 'string' && value.length <= MAX_SDP_CHARS && /^v=0\r?\n/u.test(value)
}

/** The field of the service's sign-in answer that names the workspace, as the service spells it. */
const WORKSPACE_FIELD = 'chatgptAccountId'

/** Owns the private app-server connection. No project or caller options cross this boundary. */
export class PlanVoiceServer {
	private current?: Run
	/** The sign-in the last start ran under, where one could be told: what a successor has to match. */
	identity?: string

	constructor(private readonly host: Host) {}

	/** `earlier`: what was said before the connection of this voice was lost. `from`: the sign-in
	 * that voice ran under, which this one has to run under too. */
	async start(
		sdp: string,
		language?: string,
		earlier: readonly string[] = [],
		from?: string,
	): Promise<string> {
		if (this.current) throw new PlanVoiceError(messages.busy)
		if (!isSdp(sdp)) throw new PlanVoiceError(messages.plan)
		const deps = defaultTerminalEnvDeps()
		const pathEntries = (deps.env.PATH ?? deps.env.Path ?? '').split(delimiter).filter(isAbsolute)
		if (deps.platform === 'darwin')
			pathEntries.push('/opt/homebrew/bin', '/usr/local/bin', join(deps.home, '.local', 'bin'))
		const path = [...new Set(pathEntries)].join(delimiter)
		const target = findProgram('codex', { ...deps, env: { ...deps.env, PATH: path } })
		if (!target || target.shim || !isAbsolute(target.path))
			throw new PlanVoiceError(messages.planCodex)

		let cwd: string
		try {
			cwd = mkdtempSync(join(tmpdir(), 'namzu-plan-voice-'))
		} catch {
			throw new PlanVoiceError(messages.plan)
		}
		const remove = () => {
			try {
				rmSync(cwd, { recursive: true, force: true })
			} catch {
				// The child may still be closing on Windows.
			}
		}
		let child: Child
		try {
			child = spawn(
				target.path,
				[
					'app-server',
					'--listen',
					'stdio://',
					'--disable',
					'apps',
					'--disable',
					'computer_use',
					'-c',
					'mcp_servers={}',
				],
				{
					cwd,
					env: {
						PATH: path,
						HOME: deps.home,
						CODEX_HOME: deps.env.CODEX_HOME,
						USERPROFILE: deps.env.USERPROFILE,
						SystemRoot: deps.env.SystemRoot,
						TMPDIR: deps.env.TMPDIR,
						TEMP: deps.env.TEMP,
					},
					shell: false,
					windowsHide: true,
					stdio: ['pipe', 'pipe', 'ignore'],
				},
			)
		} catch {
			remove()
			throw new PlanVoiceError(messages.plan)
		}

		const run: Run = {
			child,
			sequence: 0,
			open: false,
			deadline: setTimeout(() => this.fail(run), OPEN_TIMEOUT_MS),
		}
		this.current = run
		child.once('close', () => {
			remove()
			this.fail(run, undefined, true)
		})
		child.on('error', (error: NodeJS.ErrnoException) =>
			error.code === 'ENOENT'
				? this.fail(run, messages.planCodex)
				: this.fail(run, undefined, true),
		)
		child.stdin.on('error', () => this.fail(run, undefined, true))
		child.stdout.on('error', () => this.fail(run, undefined, true))
		this.read(run)

		try {
			await this.request(run, 'initialize', {
				clientInfo: { name: 'namzu', title: 'Namzu', version: '0.1.0' },
				capabilities: { experimentalApi: true },
			})
			this.write(run, { method: 'initialized' })
			const signedIn = object(
				await this.request(run, 'account/read', {
					refreshToken: false,
				}),
			)
			const account = object(signedIn?.account)
			if (
				account?.type !== 'chatgpt' ||
				typeof account.planType !== 'string' ||
				!PAID_PLANS.has(account.planType)
			)
				throw run.error ?? new PlanVoiceError(messages.planAccount)
			const email = typeof account.email === 'string' ? account.email : ''
			const routing = object(signedIn?.workspaceRouting)?.[WORKSPACE_FIELD]
			const accountId = typeof routing === 'string' ? routing : ''
			// The same name the engine knows the sign-in by. A workspace that is not named has none,
			// since two under one address could not be told apart.
			const scope = email
				? subscriptionAccountScope(email, account.planType, accountId || undefined)
				: undefined
			// The name of a person's own plan leaves the account id out; a successor compares that too.
			this.identity = scope && JSON.stringify([scope, accountId])
			// What was said under one sign-in is not handed to another, nor is the microphone.
			if (from !== undefined) {
				if (!from || !this.identity) throw new PlanVoiceError(messages.planUnidentified)
				if (this.identity !== from) throw new PlanVoiceError(messages.planSwitched)
			}
			const started = object(
				await this.request(run, 'thread/start', {
					ephemeral: true,
					cwd,
					sandbox: 'read-only',
					approvalPolicy: 'untrusted',
					dynamicTools: [],
					baseInstructions: this.host.reply
						? transcriptionPrompt(language, true)
						: 'Transcribe speech only. Do not act, delegate, run commands or use tools.',
					config: { 'tools.shell': false, web_search: 'disabled' },
				}),
			)
			const thread = object(started?.thread)?.id
			if (typeof thread !== 'string' || !thread || this.current !== run)
				throw run.error ?? new PlanVoiceError(messages.plan)
			run.thread = thread
			// Asked for as it is sent: recall switched off, or history cleared, while the thread started
			// is kept to.
			const recalled = this.host.recall?.(scope)
			const [answer] = await Promise.all([
				new Promise<string>((resolve, reject) => {
					run.answer = { resolve, reject }
				}),
				this.request(run, 'thread/realtime/start', {
					threadId: thread,
					version: 'v3',
					transport: { type: 'webrtc', sdp },
					outputModality: 'audio',
					includeStartupContext: false,
					clientManagedHandoffs: true,
					flushTranscriptTailOnSessionEnd: false,
					prompt: [
						transcriptionPrompt(language, this.host.reply !== undefined),
						...(recalled ? [recalled] : []),
						...(earlier.length
							? [
									`The connection was lost and this session goes on from it. What was said before, for context only; do not answer or act on it again: ${JSON.stringify(earlier)}`,
								]
							: []),
					].join(' '),
				}),
			])
			if (this.current !== run) throw run.error ?? new PlanVoiceError(messages.plan)
			clearTimeout(run.deadline)
			run.open = true
			return answer
		} catch (error) {
			if (this.current === run) this.close()
			throw error instanceof PlanVoiceError ? error : new PlanVoiceError(messages.plan)
		}
	}

	close(): void {
		const run = this.current
		if (run) this.dispose(run, messages.ended)
	}

	private dispose(run: Run, message: string): void {
		this.current = undefined
		clearTimeout(run.interruption?.deadline)
		clearTimeout(run.deadline)
		run.error = new PlanVoiceError(message)
		run.request?.reject(run.error)
		run.answer?.reject(run.error)
		if (run.thread && run.child.stdin.writable) {
			this.write(run, {
				id: ++run.sequence,
				method: 'thread/realtime/stop',
				params: { threadId: run.thread },
			})
		}
		run.child.stdin.end()
		if (run.child.exitCode !== null || run.child.signalCode !== null) return
		const kill = setTimeout(() => run.child.kill('SIGKILL'), KILL_TIMEOUT_MS)
		kill.unref()
		run.child.once('close', () => clearTimeout(kill))
		run.child.kill()
	}

	private fail(
		run: Run,
		message: string = run.open ? messages.planTransport : messages.plan,
		lost = false,
	): void {
		if (this.current !== run) return
		this.dispose(run, message)
		if (run.open) this.host.failed(message, lost)
	}

	private write(run: Run, message: Record<string, unknown>): void {
		if (run.child.stdin.writable)
			run.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
	}

	private request(run: Run, method: string, params: Record<string, unknown>): Promise<unknown> {
		if (this.current !== run || !run.child.stdin.writable)
			return Promise.reject(run.error ?? new PlanVoiceError(messages.plan))
		const id = ++run.sequence
		return new Promise((resolve, reject) => {
			run.request = { id, resolve, reject }
			this.write(run, { id, method, params })
		})
	}

	private read(run: Run): void {
		let buffered = ''
		run.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
			if (this.current !== run) return
			buffered += chunk
			let newline = buffered.indexOf('\n')
			while (newline >= 0 && this.current === run) {
				if (newline > MAX_FRAME_CHARS) return this.fail(run)
				const line = buffered.slice(0, newline)
				buffered = buffered.slice(newline + 1)
				if (line.trim()) {
					try {
						this.receive(run, object(JSON.parse(line)))
					} catch {
						return this.fail(run)
					}
				}
				newline = buffered.indexOf('\n')
			}
			if (buffered.length > MAX_FRAME_CHARS) this.fail(run)
		})
	}

	private receive(run: Run, message: Record<string, unknown> | undefined): void {
		if (!message) return
		const { id, method } = message
		if (typeof method !== 'string') {
			const request = run.request
			if (!request || id !== request.id) return
			run.request = undefined
			if ('error' in message)
				request.reject(
					new PlanVoiceError(allowanceIn(object(message.error)?.message) ?? messages.plan),
				)
			else request.resolve(message.result)
			return
		}
		if ('id' in message) {
			if (typeof id === 'string' || typeof id === 'number')
				this.write(run, { id, error: { code: -32601, message: 'Not supported' } })
			return
		}
		const params = object(message.params)
		const ownThread = run.thread && params?.threadId === run.thread
		// V3 may start an automatic Codex handoff even in a client-managed session.
		// Interrupt that turn, not the microphone. Never run a tool here, and hold
		// the user transcript until the same private turn confirms interruption.
		if (ownThread && run.open && params && method === 'turn/started') {
			const turn = object(params.turn)?.id
			if (typeof turn !== 'string' || !turn || run.interruption || run.request) {
				this.fail(run, messages.planHandoff)
				return
			}
			run.interruption = {
				turn,
				deadline: setTimeout(() => this.fail(run, messages.planHandoff), 2500),
			}
			void this.request(run, 'turn/interrupt', { threadId: run.thread, turnId: turn }).catch(() =>
				this.fail(run, messages.planHandoff),
			)
			return
		}
		const pending = run.interruption
		if (ownThread && pending && params) {
			if (method === 'turn/completed') {
				const turn = object(params.turn)
				if (turn?.id !== pending.turn || turn.status !== 'interrupted') {
					this.fail(run, messages.planHandoff)
					return
				}
				clearTimeout(pending.deadline)
				run.interruption = undefined
				if (pending.final !== undefined)
					this.host.event('thread/realtime/transcript/done', { role: 'user', text: pending.final })
				return
			}
			if (
				method === 'item/started' &&
				params.turnId === pending.turn &&
				object(params.item)?.type === 'userMessage'
			)
				return
		}
		if (
			method === 'turn/started' ||
			method === 'item/started' ||
			(ownThread &&
				(method === 'thread/realtime/item/added' ||
					method === 'thread/realtime/item/started' ||
					method === 'thread/realtime/item/completed') &&
				object(params?.item)?.type === 'turnInputAccepted')
		) {
			this.fail(run, messages.planHandoff)
			return
		}
		if (!ownThread || !params) return
		if (method === 'thread/realtime/error' || method === 'thread/realtime/closed') {
			this.fail(
				run,
				allowanceIn(params.message),
				method === 'thread/realtime/closed' && params.reason === 'transport_closed',
			)
			return
		}
		if (method === 'thread/realtime/sdp' && isSdp(params.sdp)) {
			run.answer?.resolve(params.sdp)
			run.answer = undefined
			return
		}
		if (!run.open) return
		if (method === 'thread/realtime/transcript/done' && params.role === 'assistant') {
			const text = params.text
			if (!this.host.reply || run.interruption || typeof text !== 'string') return
			if (text.length > MAX_TRANSCRIPT_CHARS) {
				this.fail(run, messages.limit)
				return
			}
			if (text.trim()) this.host.reply(text)
			return
		}
		if (params.role !== 'user') return
		const field =
			method === 'thread/realtime/transcript/delta'
				? 'delta'
				: method === 'thread/realtime/transcript/done'
					? 'text'
					: undefined
		const text = field && params[field]
		if (!field || typeof text !== 'string') return
		if (text.length > MAX_TRANSCRIPT_CHARS) {
			this.fail(run, messages.limit)
			return
		}
		if (pending && field === 'text') {
			if (pending.final !== undefined) this.fail(run, messages.planHandoff)
			else {
				pending.final = text
				this.host.held?.()
			}
			return
		}
		this.host.event(method, { role: 'user', [field]: text })
	}
}
