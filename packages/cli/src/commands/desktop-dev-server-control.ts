/**
 * The development servers of a conversation as the person works them from the application's
 * Browser pane: see where each stands, run one, stop one and read its output.
 *
 * A run from here is the same start as the model's `dev_server`: the same registry, the same line,
 * the same folder trust, and the line goes by the same rules, hooks and permission mode as a
 * background `bash` command before it runs. The difference is who is asking. There is no turn to
 * run it in, so the line is judged here and a question is put to the person through the
 * conversation.
 */

import { randomUUID } from 'node:crypto'
import {
	type AuthorizationGate,
	type BackgroundJobRegistry,
	type PluginLifecycleManager,
	type ResumeHandler,
	type SessionId,
	type ToolContext,
	type ToolDefinition,
	type ToolReviewPrompt,
	bindOwner,
	createPreToolUseShellHook,
	generateTurnId,
	getBuiltinTools,
	pinBashWorkingDirectory,
	shellLineToolEscalation,
} from '@namzu/sdk'
import type {
	DevServers,
	RestedServer,
	RunCommand,
	ServerOutput,
	ServersSnapshot,
} from '../integrations/dev-servers/servers.js'
import type { PermissionMode } from '../permissions/mode.js'

/** What the person's run is judged by when it is made, and asked through if it must be. */
export interface PersonRun {
	/** Puts the question to the person. */
	readonly ask: ToolReviewPrompt
	/** The permission mode as it stands now. */
	readonly mode: () => PermissionMode
}

export interface DevServerControl {
	snapshot(): Promise<ServersSnapshot>
	/**
	 * Starts the named server. Resolves once its start is under way or has been turned down; where
	 * it stands after that, {@link snapshot} says.
	 */
	run(name: string, by: PersonRun): Promise<void>
	stop(name: string): Promise<void>
	/** Every running one, as Namzu's own doing. */
	stopAll(): Promise<void>
	/** Stops every running one as unwatched, and says what each was. */
	rest(): Promise<readonly RestedServer[]>
	/**
	 * Starts one of those again as it was, asking nobody. False where its folder is not trusted,
	 * its entry reads differently, its port is taken, the permission settings would now stop it or
	 * ask about it by a rule, or the person never said yes to it and the mode now asks.
	 */
	wake(rested: RestedServer, mode: () => PermissionMode): Promise<boolean>
	output(name: string): Promise<ServerOutput | undefined>
}

export interface DevServerControlDeps {
	/** The conversation's one registry of servers, shared with the model's tool. */
	readonly servers: () => Promise<DevServers>
	readonly trusted: () => boolean
	readonly sessionId: () => SessionId
	readonly cwd: string
	/** The working directory, then the added directories. */
	readonly roots: () => readonly string[]
	/** The gate of the conversation, built from its rules as they stand now. */
	readonly gate: () => AuthorizationGate
	/** Whether a rule a person wrote asks about this call. */
	readonly askedByRule: (call: Parameters<AuthorizationGate['evaluate']>[0]) => boolean
	/** The conversation's review, answering as it does for the model's calls. */
	readonly review: (ask: ToolReviewPrompt, mode: PermissionMode) => ResumeHandler
	readonly hooks: () => Pick<PluginLifecycleManager, 'executeHooks' | 'listHooks'> | undefined
	/** Where the job runs from and what it is given, read when one starts. */
	readonly jobs: {
		readonly registry: BackgroundJobRegistry
		readonly owner: string
		readonly outputDirectory: () => string | undefined
		readonly env: () => Record<string, string> | undefined
		readonly pathDirs: () => readonly string[]
		/** Told of each job started for the person, before it can have ended. */
		readonly started: (jobId: string) => void
	}
	readonly signal: AbortSignal
}

const NOT_ASKED = 'The permission settings of this conversation do not allow this command.'
const DECLINED = 'The person did not approve this command.'
/** The modes a command runs under with no question to the person. */
const ASKS_NOTHING: ReadonlySet<PermissionMode> = new Set(['bypass', 'classify', 'auto'])

export function createDevServerControl(deps: DevServerControlDeps): DevServerControl {
	const bash = getBuiltinTools().find((tool) => tool.name === 'bash') as ToolDefinition | undefined

	/** The rules, the hooks and the mode, then the question where one is left. */
	const allowed = async (
		input: Record<string, unknown>,
		command: string,
		workdir: string | undefined,
		by: PersonRun,
	): Promise<{ readonly error: string; readonly refusal: 'declined' | 'refused' } | undefined> => {
		if (!bash) return { error: 'The shell tool is not available.', refusal: 'refused' }
		const dialect = bash.commandDialect?.({ sandboxed: false }) ?? 'sh'
		const call = { toolName: 'bash', toolInput: input, toolDef: bash, commandDialect: dialect }
		const verdict = deps.gate().evaluate(call)
		if (verdict.decision === 'deny') return { error: verdict.reason, refusal: 'refused' }
		const preTool = createPreToolUseShellHook({
			manager: deps.hooks(),
			sessionId: deps.sessionId(),
			signal: deps.signal,
		})
		if (preTool) {
			const hooked = await preTool(command, `devserver_${randomUUID()}`)
			if (hooked.kind !== 'run') return { error: NOT_ASKED, refusal: 'refused' }
		}
		const escalation = await shellLineToolEscalation(command, {
			roots: deps.roots(),
			cwd: workdir ?? deps.cwd,
			sandboxed: false,
			dialect,
		})
		const mode = by.mode()
		// What a rule allows outright is not asked about, as for a call of the model's; `plan`
		// looks at those too.
		if (verdict.decision === 'allow' && escalation === undefined && mode !== 'plan') return
		let answered: 'reject' | undefined
		const review = deps.review(async (request) => {
			const answer = await by.ask(request)
			if (answer.kind === 'reject') answered = 'reject'
			return answer
		}, mode)
		const decision = await review({
			type: 'tool_review',
			sessionId: deps.sessionId(),
			turnId: generateTurnId(),
			toolCalls: [
				{
					id: randomUUID(),
					name: 'bash',
					input,
					isDestructive: bash.isDestructive?.(input as never) === true,
					authorization: {
						decision: verdict.decision,
						reason: verdict.reason,
						...(deps.askedByRule(call) ? { askRule: true as const } : {}),
					},
					...(escalation ? { escalation } : {}),
				},
			],
		} as Parameters<ResumeHandler>[0])
		if (decision.action === 'approve_tools') return
		return answered === 'reject'
			? { error: DECLINED, refusal: 'declined' }
			: { error: NOT_ASKED, refusal: 'refused' }
	}

	/**
	 * Whether a line that ran once runs again with nobody asked: the person said yes to it, or the
	 * mode as it is now puts no question. One that only never needed asking, in another mode, is
	 * judged as a new run is, and refused where that would ask.
	 */
	const stillAllowed = async (
		command: string,
		workdir: string | undefined,
		mode: PermissionMode,
		approved: boolean,
	): Promise<boolean> => {
		if (!bash || mode === 'plan') return false
		const input = { command, run_in_background: true, ...(workdir ? { workdir } : {}) }
		const dialect = bash.commandDialect?.({ sandboxed: false }) ?? 'sh'
		const call = { toolName: 'bash', toolInput: input, toolDef: bash, commandDialect: dialect }
		if (deps.gate().evaluate(call).decision === 'deny' || deps.askedByRule(call)) return false
		if (!approved && !ASKS_NOTHING.has(mode))
			return (
				(await allowed(input, command, workdir, {
					mode: () => mode,
					ask: async () => ({ kind: 'reject' }),
				})) === undefined
			)
		const preTool = createPreToolUseShellHook({
			manager: deps.hooks(),
			sessionId: deps.sessionId(),
			signal: deps.signal,
		})
		return !preTool || (await preTool(command, `devserver_${randomUUID()}`)).kind === 'run'
	}

	type Judge = (
		input: Record<string, unknown>,
		command: string,
		workdir: string | undefined,
	) => ReturnType<typeof allowed>

	const runner =
		(judge: Judge): RunCommand =>
		async (call, hooks) => {
			try {
				return await launch(judge, call, hooks)
			} catch (error) {
				// Said on the server's row: nobody else is there to hear it.
				return {
					error: error instanceof Error ? error.message : String(error),
					refusal: 'failed',
				}
			}
		}

	const launch = async (
		judge: Judge,
		{ command, name, workdir }: Parameters<RunCommand>[0],
		hooks: Parameters<RunCommand>[1],
	): ReturnType<RunCommand> => {
		const input = {
			command,
			// The job goes by the entry's name, as one the model started does.
			description: name,
			run_in_background: true,
			...(workdir ? { workdir } : {}),
		}
		const turnedDown = await judge(input, command, workdir)
		if (turnedDown) return turnedDown
		await hooks?.beforeLaunch?.()
		const outputDirectory = deps.jobs.outputDirectory()
		const env = deps.jobs.env()
		const bound = bindOwner(deps.jobs.registry, deps.jobs.owner, {
			workingDirectory: deps.cwd,
			pathDirs: deps.jobs.pathDirs,
			...(outputDirectory !== undefined ? { outputDirectory } : {}),
			...(env ? { env } : {}),
		})
		const context = {
			sessionId: deps.sessionId(),
			turnId: generateTurnId(),
			workingDirectory: deps.cwd,
			abortSignal: deps.signal,
			env: {},
			log: () => {},
			backgroundJobs: {
				...bound,
				start: (params: Parameters<typeof bound.start>[0]) => {
					const job = bound.start(params)
					deps.jobs.started(job.id)
					return job
				},
			},
		} as unknown as ToolContext
		pinBashWorkingDirectory(context, deps.cwd)
		const tool = bash as ToolDefinition
		const result = await tool.execute(tool.inputSchema.parse(input) as never, context)
		const jobId = (result.data as { jobId?: unknown } | undefined)?.jobId
		if (result.success && typeof jobId === 'string') return { jobId }
		return { error: result.error ?? result.output, refusal: 'failed' }
	}

	return {
		snapshot: async () => (await deps.servers()).snapshot(),
		async run(name, by) {
			const servers = await deps.servers()
			if (!deps.trusted()) return servers.refuseUntrusted(name)
			// The yes is remembered with the server, for when it is started again unasked.
			const noting: PersonRun = {
				mode: by.mode,
				ask: async (request) => {
					const answer = await by.ask(request)
					if (answer.kind !== 'reject')
						for (const { input } of request.toolCalls)
							servers.approvedByPerson((input as { command: string }).command)
					return answer
				},
			}
			// Answered once the server is taken, not once the person has been: a question can
			// wait for as long as they like.
			await new Promise<void>((done, fail) => {
				servers
					.start(
						name,
						runner((...line) => allowed(...line, noting)),
						deps.signal,
						undefined,
						{
							claimed: done,
							replaceOwn: true,
							// The application opens it in a tab of the person's own.
							showsPage: true,
						},
					)
					.then(() => done(), fail)
			})
		},
		async stop(name) {
			await (await deps.servers()).stop(name, undefined, 'person')
		},
		stopAll: async () => (await deps.servers()).stopAll(),
		rest: async () => (await deps.servers()).rest(),
		async wake(rested, mode) {
			const servers = await deps.servers()
			if (!deps.trusted()) return false
			const same = await servers.sameStart(rested)
			if (
				!same ||
				!(await stillAllowed(same.command, same.workdir, mode(), rested.approved === true))
			)
				return false
			// Judged above: a line that reads otherwise by now is not that one.
			const judged: Judge = async (_input, command) =>
				command === same.command ? undefined : { error: NOT_ASKED, refusal: 'refused' }
			let claimed = false
			await new Promise<void>((done, fail) => {
				servers
					.start(rested.name, runner(judged), deps.signal, undefined, {
						claimed: () => {
							claimed = true
							done()
						},
						port: rested.port,
						showsPage: true,
						approved: rested.approved === true,
					})
					.then(() => done(), fail)
			})
			return claimed
		},
		output: async (name) => (await deps.servers()).output(name),
	}
}
