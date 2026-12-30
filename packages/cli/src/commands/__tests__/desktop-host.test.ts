import { execFileSync } from 'node:child_process'
import {
	appendFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as sdk from '@namzu/sdk'
import {
	ACPServer,
	DiskLogMedium,
	DiskSessionLog,
	DiskTaskStore,
	FileTaskStore,
	type HarnessAdapter,
	HostCommandRegistry,
	type MCPJsonRpcMessage,
	type MCPTransport,
	type Message,
	MockLLMProvider,
	PalRuntime,
	type SessionRecordDraft,
	ToolManager,
	asSessionId,
	createAssistantMessage,
	createToolMessage,
	createToolPresenter,
	createUserMessage,
	drainQuery,
	generateMessageId,
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTurnId,
	getBuiltinTools,
	toolset,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { recordTurn } from '../../__fixtures__/session-log.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'
import {
	archiveConversation,
	closeSessions,
	loadConversation,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import * as sessionStorage from '../../integrations/sessions/store.js'
import { namzuHomePath } from '../../integrations/state/home.js'
import { LogWriter } from '../../integrations/subagents/__fixtures__/session-logs.js'
import { teamNameFor } from '../../integrations/teams/runner.js'
import { threadBrief } from '../../integrations/threads/prompt.js'
import {
	createConversationCheckout,
	holdConversationCheckout,
} from '../../integrations/worktrees/conversation-checkout.js'
import { claimPalConversation } from '../../pals/conversations.js'
import * as palConversations from '../../pals/conversations.js'
import * as palEnvironment from '../../pals/environment.js'
import { createPal, getCliPalStore, getPal, getPalRevision, listPals } from '../../pals/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { confirmedJob, sandbox } from '../../schedule/__tests__/fixtures.js'
import { schedulePaths } from '../../schedule/paths.js'
import { createJob, readJob } from '../../schedule/store/jobs.js'
import { withCliHarnesses } from '../acp-harness.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'
import { providerPaused } from './support/provider-paused.js'

let root: string
let cwd: string
const withoutJournalMetadata = <T extends { time?: unknown; messageId?: string }>(
	rows: readonly T[],
) => rows.map(({ time: _time, messageId: _messageId, ...row }) => row)
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-desktop-host-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

it('does not treat an unreadable task as a deletion or expose its parse error', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const store = new DiskTaskStore({
			paths: state.paths,
			session: { sessionId },
			tenantId: state.tenantId,
		})
		const task = await store.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Important work',
		})
		writeFileSync(state.paths.taskFile({ sessionId }, task.id), '{PRIVATE_BROKEN_RECORD')
		await expect(host['namzu/tasks/list']({ sessionId })).rejects.toThrow(
			'Task list unavailable; its records could not be read completely.',
		)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('authorizes and reads tasks through the same state if the application home changes during lookup', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const replacementHome = join(root, 'replacement-state')
	mkdirSync(replacementHome)
	try {
		const store = new DiskTaskStore({
			paths: state.paths,
			session: { sessionId },
			tenantId: state.tenantId,
		})
		const originalTask = await store.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Authorized work',
		})
		vi.stubEnv('NAMZU_HOME', replacementHome)
		const replacement = await openSessions(cwd)
		try {
			await new DiskTaskStore({
				paths: replacement.paths,
				session: { sessionId },
				tenantId: replacement.tenantId,
			}).create({
				sessionId,
				turnId: generateTurnId(),
				subject: 'UNAUTHORIZED_REPLACEMENT_RECORD',
			})
		} finally {
			closeSessions(replacement)
		}
		vi.stubEnv('NAMZU_HOME', state.root)
		const actualOpen = sessionStorage.openSessionScope
		const opened = vi
			.spyOn(sessionStorage, 'openSessionScope')
			.mockImplementation(async (...args) => {
				const selected = await actualOpen(...args)
				const get = selected.store.ownsSession.bind(selected.store)
				selected.store.ownsSession = async (...lookup) => {
					const result = await get(...lookup)
					vi.stubEnv('NAMZU_HOME', replacementHome)
					return result
				}
				return selected
			})
		expect(await host['namzu/tasks/list']({ sessionId })).toMatchObject({
			tasks: [{ taskId: originalTask.id, subject: 'Authorized work' }],
		})
		expect(opened).toHaveBeenCalledTimes(1)
	} finally {
		vi.stubEnv('NAMZU_HOME', state.root)
		closeSessions(state)
		await owner.close()
	}
})

/**
 * Says when a task list was written, its files and its folder. A filesystem keeps its own times,
 * some only to a few milliseconds, so the order of two writes a test makes is stated here and not
 * left to the clock.
 */
function writtenAt(directory: string, iso: string): void {
	const at = new Date(iso)
	for (const name of readdirSync(directory)) utimesSync(join(directory, name), at, at)
	utimesSync(directory, at, at)
}

async function twoLists() {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const team = new FileTaskStore({
		listId: teamNameFor(sessionId),
		rootDir: join(state.root, 'tasks'),
	})
	const alone = new DiskTaskStore({
		paths: state.paths,
		session: { sessionId },
		tenantId: state.tenantId,
	})
	return {
		team,
		alone,
		teamDir: team.directory,
		aloneDir: state.paths.tasks({ sessionId }),
		plan: (store: DiskTaskStore | FileTaskStore, subject: string) =>
			store.create({ sessionId, turnId: generateTurnId(), subject }),
		read: () => host['namzu/tasks/list']({ sessionId }),
		close: async () => {
			closeSessions(state)
			await owner.close()
		},
	}
}

/** The records' own clock; the files are stated apart, with `writtenAt`. */
function recordedAt(iso: string): void {
	vi.useFakeTimers({ toFake: ['Date'] })
	vi.setSystemTime(new Date(iso))
}

it('keeps an edited team task as the plan over a solo plan written before the edit', async () => {
	const lists = await twoLists()
	try {
		recordedAt('2026-11-01T10:00:00Z')
		const planned = await lists.plan(lists.team, 'Planned with teammates on')
		writtenAt(lists.teamDir, '2026-11-01T10:00:00Z')
		recordedAt('2026-11-01T11:00:00Z')
		const alone = await lists.plan(lists.alone, 'Planned alone')
		writtenAt(lists.aloneDir, '2026-11-01T11:00:00Z')
		expect(await lists.read()).toMatchObject({ tasks: [{ taskId: alone.id }] })
		await lists.team.update(planned.id, { subject: 'Reworded with teammates on' })
		writtenAt(lists.teamDir, '2026-11-01T12:00:00Z')
		expect(await lists.read()).toMatchObject({
			tasks: [{ taskId: planned.id, subject: 'Reworded with teammates on' }],
		})
	} finally {
		vi.useRealTimers()
		await lists.close()
	}
})

it('does not take a lock file made and removed beside the team tasks for a change', async () => {
	const lists = await twoLists()
	try {
		recordedAt('2026-11-01T10:00:00Z')
		const planned = await lists.plan(lists.team, 'Planned with teammates on')
		await lists.team.claimTask(planned.id, 'alice')
		writtenAt(lists.teamDir, '2026-11-01T10:00:00Z')
		recordedAt('2026-11-01T11:00:00Z')
		const alone = await lists.plan(lists.alone, 'Planned alone')
		writtenAt(lists.aloneDir, '2026-11-01T11:00:00Z')
		expect(await lists.team.claimTask(planned.id, 'bob')).toMatchObject({ ok: false })
		// The refused claim left only the folder's own time later than the solo plan.
		const later = new Date('2026-11-01T12:00:00Z')
		utimesSync(lists.teamDir, later, later)
		expect(await lists.read()).toMatchObject({ tasks: [{ taskId: alone.id }] })
	} finally {
		vi.useRealTimers()
		await lists.close()
	}
})

it('never replaces a list that holds tasks with an empty one', async () => {
	const lists = await twoLists()
	try {
		const alone = await lists.plan(lists.alone, 'Planned alone')
		writtenAt(lists.aloneDir, '2026-11-01T10:00:00Z')
		// A team list whose first creation failed holds a counter and no task.
		mkdirSync(lists.teamDir, { recursive: true })
		writeFileSync(join(lists.teamDir, '.highwatermark'), '1\n')
		expect(await lists.read()).toMatchObject({ tasks: [{ taskId: alone.id }] })
		// So does one whose last task was deleted.
		const planned = await lists.plan(lists.team, 'Planned with teammates on')
		await lists.team.delete(planned.id)
		expect(await lists.read()).toMatchObject({ tasks: [{ taskId: alone.id }] })
	} finally {
		await lists.close()
	}
})

it.each(['team', 'alone'] as const)(
	'settles two lists written at the same moment by their records: %s was recorded later',
	async (later) => {
		const lists = await twoLists()
		try {
			recordedAt('2026-11-01T10:00:00Z')
			const first = await lists.plan(later === 'team' ? lists.alone : lists.team, 'Recorded first')
			recordedAt('2026-11-01T11:00:00Z')
			const second = await lists.plan(later === 'team' ? lists.team : lists.alone, 'Then this')
			writtenAt(lists.teamDir, '2026-11-01T12:00:00Z')
			writtenAt(lists.aloneDir, '2026-11-01T12:00:00Z')
			const read = await lists.read()
			expect(read).toMatchObject({ tasks: [{ taskId: second.id }] })
			expect(read).not.toMatchObject({ tasks: [{ taskId: first.id }] })
		} finally {
			vi.useRealTimers()
			await lists.close()
		}
	},
)

it.each(['team', 'alone'] as const)(
	'takes no time from a record the %s list does not show',
	async (foreign) => {
		const lists = await twoLists()
		try {
			const dirOf = { team: lists.teamDir, alone: lists.aloneDir }
			const other = foreign === 'team' ? 'alone' : 'team'
			const older = await lists.plan(lists[foreign], 'The older plan')
			writtenAt(dirOf[foreign], '2026-11-01T10:00:00Z')
			const plan = await lists.plan(lists[other], 'The plan')
			writtenAt(dirOf[other], '2026-11-01T11:00:00Z')
			const hidden = await lists[foreign].create({
				sessionId: older.sessionId,
				turnId: generateTurnId(),
				tenantId: generateTenantId(),
				subject: 'Kept for another tenant',
			})
			const later = new Date('2026-11-01T12:00:00Z')
			utimesSync(join(dirOf[foreign], `${hidden.id}.json`), later, later)
			expect(await lists.read()).toMatchObject({ tasks: [{ taskId: plan.id }] })
		} finally {
			await lists.close()
		}
	},
)

it('does not treat a damaged team task as a deletion', async () => {
	const lists = await twoLists()
	try {
		await lists.plan(lists.team, 'First')
		const second = await lists.plan(lists.team, 'Second')
		writeFileSync(join(lists.teamDir, `${second.id}.json`), '{PRIVATE_BROKEN_RECORD')
		await expect(lists.read()).rejects.toThrow(
			'Task list unavailable; its records could not be read completely.',
		)
	} finally {
		await lists.close()
	}
})

it('reads the plan from the team list a conversation with teammates on writes it to', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		vi.useFakeTimers({ toFake: ['Date'] })
		vi.setSystemTime(new Date('2026-11-01T10:00:00Z'))
		const team = new FileTaskStore({
			listId: teamNameFor(sessionId),
			rootDir: join(state.root, 'tasks'),
		})
		const planned = await team.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Planned with teammates on',
		})
		writtenAt(team.directory, '2026-11-01T10:00:00Z')
		expect(await host['namzu/tasks/list']({ sessionId })).toEqual({
			tasks: [expect.objectContaining({ taskId: planned.id, status: 'pending' })],
		})
		// A later plan in the conversation's own folder (teammates turned off since) is the plan.
		vi.setSystemTime(new Date('2026-11-01T11:00:00Z'))
		const own = await new DiskTaskStore({
			paths: state.paths,
			session: { sessionId },
			tenantId: state.tenantId,
		}).create({ sessionId, turnId: generateTurnId(), subject: 'Planned alone, later' })
		writtenAt(state.paths.tasks({ sessionId }), '2026-11-01T11:00:00Z')
		expect(await host['namzu/tasks/list']({ sessionId })).toEqual({
			tasks: [expect.objectContaining({ taskId: own.id })],
		})
	} finally {
		vi.useRealTimers()
		closeSessions(state)
		await owner.close()
	}
})

it('refuses a Pal task snapshot when its captured claim disappears during authorization', async () => {
	const pal = createPal({ name: 'Task ownership fixture' })
	const owner = runtime()
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const host = createDesktopHostExtensions(owner, pal.workspace)
	const lookup = vi.spyOn(palConversations, 'palConversationBinding').mockResolvedValueOnce(null)
	try {
		await expect(host['namzu/tasks/list']({ sessionId })).rejects.toThrow(
			'This conversation is not claimed by this Pal.',
		)
	} finally {
		lookup.mockRestore()
		await owner.close()
	}
})
function runtime(overrides: Partial<AcpRuntimeDependencies> = {}) {
	return createCliAcpRuntime(
		{
			config: {},
			formatter: {
				name: 'text',
				print: () => {},
				info: () => {},
				error: () => {},
			},
		},
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
			...overrides,
		} as unknown as AcpRuntimeDependencies,
	)
}

it('keeps side-chat requests scoped to the published conversation and cancels them independently', async () => {
	const owner = runtime()
	const sessionId = generateSessionId()
	const foreign = generateSessionId()
	const host = createDesktopHostExtensions(owner, cwd, (id) => (id === sessionId ? cwd : undefined))
	host['namzu/project/trust']({ confirmed: true, cwd })
	const messages = [{ role: 'assistant', text: 'The server is on port 3000.' }] as const
	const request = {
		sessionId,
		requestId: 'side-question',
		question: 'Is it local?',
		turns: [],
		history: messages,
	}
	let entered = () => {}
	const started = new Promise<void>((resolve) => {
		entered = resolve
	})
	const ask = vi
		.spyOn(owner, 'askSideChat')
		.mockImplementation(async (_id, _question, _turns, _history, signal) => {
			entered()
			await new Promise<void>((resolve) =>
				signal.addEventListener('abort', () => resolve(), { once: true }),
			)
			return undefined
		})
	try {
		const send = host['namzu/side-chat/ask']
		const cancel = host['namzu/side-chat/cancel']
		if (!send || !cancel) throw new Error('Missing side-chat methods')
		await expect(send({ ...request, sessionId: foreign })).rejects.toThrow('does not belong')
		await expect(
			send({ ...request, history: [{ role: 'tool', text: 'tool data' }] }),
		).rejects.toThrow('Invalid side-chat message.')
		const pending = send(request)
		await started
		expect(ask).toHaveBeenCalledExactlyOnceWith(
			sessionId,
			'Is it local?',
			[],
			messages,
			expect.any(AbortSignal),
			// This host has no channel to say what the side chat is doing; the folder opens a
			// conversation only read so far.
			undefined,
			cwd,
		)
		const signal = ask.mock.calls[0]?.[4]
		cancel({ sessionId: foreign, requestId: request.requestId })
		expect(signal?.aborted).toBe(false)
		cancel(request)
		await expect(pending).resolves.toBeNull()
		expect(signal?.aborted).toBe(true)
	} finally {
		await owner.close()
	}
})

it('takes live input back only for a published conversation of this workspace', async () => {
	const owner = runtime()
	const sessionId = generateSessionId()
	const withdraw = vi.spyOn(owner, 'liveInputWithdraw').mockResolvedValue({ withdrawn: true })
	const host = createDesktopHostExtensions(owner, cwd, (id) => (id === sessionId ? cwd : undefined))
	host['namzu/project/trust']({ confirmed: true, cwd })
	const take = (params: Record<string, unknown>) =>
		host['namzu/conversations/input/withdraw']?.({
			sessionId,
			scopeId: 'scope',
			inputId: 'entry',
			...params,
		})
	try {
		expect(await take({})).toEqual({ withdrawn: true })
		expect(withdraw).toHaveBeenCalledExactlyOnceWith(
			sessionId,
			{ scopeId: 'scope', inputId: 'entry' },
			expect.objectContaining({ root: join(root, 'state') }),
		)
		await expect(take({ sessionId: generateSessionId() })).rejects.toThrow('does not belong')
		await expect(take({ prompt: 'Text' })).rejects.toThrow('accepts only')
		expect(withdraw).toHaveBeenCalledTimes(1)
	} finally {
		await owner.close()
	}
})

it('reads and changes a goal only for a conversation this host published', async () => {
	const owner = runtime()
	const sessionId = generateSessionId()
	const foreign = generateSessionId()
	const read = vi.spyOn(owner, 'goalState').mockResolvedValue({ goal: null })
	const change = vi.spyOn(owner, 'changeGoal').mockResolvedValue({ goal: null })
	const host = createDesktopHostExtensions(owner, cwd, (id) => (id === sessionId ? cwd : undefined))
	host['namzu/project/trust']({ confirmed: true, cwd })
	try {
		const get = host['namzu/goal/get']
		const set = host['namzu/goal/change']
		if (!get || !set) throw new Error('Missing goal methods')
		await expect(get({ sessionId: foreign })).rejects.toThrow('does not belong')
		await expect(set({ sessionId: foreign, action: 'clear' })).rejects.toThrow('does not belong')
		await expect(set({ sessionId, action: 'forget' })).rejects.toThrow('Invalid goal request.')
		expect(read).not.toHaveBeenCalled()
		expect(change).not.toHaveBeenCalled()
		await get({ sessionId })
		await set({ sessionId, action: 'line', text: 'Make the tests pass' })
		expect(read).toHaveBeenCalledExactlyOnceWith(sessionId, expect.anything())
		expect(change).toHaveBeenCalledExactlyOnceWith(
			sessionId,
			cwd,
			'line',
			'Make the tests pass',
			expect.any(AbortSignal),
		)
	} finally {
		await owner.close()
	}
})

it('admits live input only for the current published ordinary slot after fresh scoped ownership', async () => {
	const owner = runtime()
	const sessionId = generateSessionId()
	const foreign = generateSessionId()
	const status = vi
		.spyOn(owner, 'liveInputStatus')
		.mockResolvedValue({ available: true, scopeId: 'scope', inputs: [] })
	const accept = vi
		.spyOn(owner, 'liveInput')
		.mockResolvedValue({ accepted: true, scopeId: 'scope', inputId: 'entry' })
	const host = createDesktopHostExtensions(owner, cwd, (id) => (id === sessionId ? cwd : undefined))
	host['namzu/project/trust']({ confirmed: true, cwd })
	const indexed = vi.spyOn(sessionStorage, 'openSessions')
	try {
		expect(await host['namzu/conversations/input/status']?.({ sessionId })).toEqual({
			available: true,
			scopeId: 'scope',
			inputs: [],
		})
		expect(
			await host['namzu/conversations/input']?.({
				sessionId,
				scopeId: 'scope',
				inputId: 'entry',
				prompt: '  Exact operator text  ',
			}),
		).toEqual({ accepted: true, scopeId: 'scope', inputId: 'entry' })
		expect(accept).toHaveBeenCalledWith(
			sessionId,
			{
				scopeId: 'scope',
				inputId: 'entry',
				prompt: '  Exact operator text  ',
			},
			expect.objectContaining({ root: join(root, 'state') }),
		)
		// The effort and speed chosen with it go along; `null` is the default one.
		await host['namzu/conversations/input']?.({
			sessionId,
			scopeId: 'scope',
			inputId: 'second',
			prompt: 'Text',
			effort: 'high',
			speed: null,
		})
		expect(accept).toHaveBeenLastCalledWith(
			sessionId,
			{ scopeId: 'scope', inputId: 'second', prompt: 'Text', effort: 'high', speed: null },
			expect.objectContaining({ root: join(root, 'state') }),
		)
		await expect(
			host['namzu/conversations/input']?.({
				sessionId,
				scopeId: 'scope',
				inputId: 'third',
				prompt: 'Text',
				effort: 'most',
			}),
		).rejects.toThrow('Invalid reasoning effort')
		await expect(
			host['namzu/conversations/input']?.({
				sessionId: foreign,
				scopeId: 'scope',
				inputId: 'entry',
				prompt: 'Foreign text',
			}),
		).rejects.toThrow('does not belong')
		await expect(
			host['namzu/conversations/input']?.({
				sessionId,
				scopeId: 'scope',
				inputId: 'entry',
				prompt: 'Text',
				options: { permissionMode: 'auto' },
			}),
		).rejects.toThrow('accepts only')
		expect(accept).toHaveBeenCalledTimes(2)
		expect(status).toHaveBeenCalledTimes(1)
		expect(indexed).not.toHaveBeenCalled()
	} finally {
		await owner.close()
	}
})

it.each(['slot', 'home'] as const)(
	'refuses live input after its %s changes during authorization',
	async (change) => {
		const owner = runtime()
		const sessionId = generateSessionId()
		const accept = vi.spyOn(owner, 'liveInput').mockResolvedValue({
			accepted: true,
			scopeId: 'scope',
			inputId: 'entry',
		})
		let published: string | undefined = cwd
		const host = createDesktopHostExtensions(owner, cwd, (id) =>
			id === sessionId ? published : undefined,
		)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const actual = sessionStorage.openSessionScope
		vi.spyOn(sessionStorage, 'openSessionScope').mockImplementation(async (...args) => {
			const scope = await actual(...args)
			const read = scope.store.ownsSession.bind(scope.store)
			scope.store.ownsSession = async (...lookup) => {
				const result = await read(...lookup)
				if (change === 'slot') published = undefined
				else {
					mkdirSync(join(root, 'replacement'))
					vi.stubEnv('NAMZU_HOME', join(root, 'replacement'))
				}
				return result
			}
			return scope
		})
		try {
			await expect(
				host['namzu/conversations/input']?.({
					sessionId,
					scopeId: 'scope',
					inputId: 'entry',
					prompt: 'Retain me',
				}),
			).rejects.toThrow(change === 'slot' ? 'does not belong' : 'owned ordinary')
			expect(accept).not.toHaveBeenCalled()
		} finally {
			await owner.close()
		}
	},
)
async function seeded(
	prompt = 'Stored request',
	id?: ReturnType<typeof generateSessionId>,
	attachments?: Parameters<typeof createUserMessage>[1],
) {
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state, id)
	await drainQuery({
		provider: new MockLLMProvider({ responseText: 'Stored answer' }),
		messages: [createUserMessage(prompt, attachments)],
		toolsets: [],
		agentId: 'fixture',
		agentName: 'Fixture',
		sessionLog: DiskSessionLog.at(state.paths, { sessionId }),
		sessionId,
		tenantId: state.tenantId,
		projectId: state.projectId,
		topicId: state.topicId,
		workingDirectory: cwd,
		turnConfig: {
			model: 'mock',
			maxIterations: 2,
			tokenBudget: 100_000,
			timeoutMs: 30_000,
		},
	})
	return { state, sessionId }
}
/** Every whole read of a log from here on, by the file read. */
function watchLogReads(): string[] {
	const read: string[] = []
	const stream = DiskLogMedium.prototype.stream
	vi.spyOn(DiskLogMedium.prototype, 'stream').mockImplementation(function (
		this: DiskLogMedium,
		offset,
	) {
		read.push(this.file)
		return stream.call(this, offset)
	})
	const scan = DiskLogMedium.prototype.scan
	vi.spyOn(DiskLogMedium.prototype, 'scan').mockImplementation(function (
		this: DiskLogMedium,
		offset,
		visit,
	) {
		read.push(this.file)
		return scan.call(this, offset, visit)
	})
	return read
}

it('lists many conversations reading each log once', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	try {
		const ids: string[] = []
		for (let n = 0; n < 60; n++) {
			const id = await startConversation(state)
			await recordTurn(state, id, [createUserMessage(`Made-up request ${n}`)])
			ids.push(id)
		}
		// The first list catches the index up with the logs; what is counted is a list after it.
		await host['namzu/conversations/list']()
		const read = watchLogReads()
		expect(await host['namzu/conversations/list']()).toHaveLength(60)
		expect(ids.map((id) => read.filter((file) => file.endsWith(`${id}.jsonl`)).length)).toEqual(
			ids.map(() => 1),
		)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('lists a damaged conversation as far as it reads, and still refuses to open it', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	try {
		const sound = await startConversation(state)
		await recordTurn(state, sound, [createUserMessage('A sound conversation')])
		const damaged = await startConversation(state)
		await recordTurn(state, damaged, [createUserMessage('Words before the damage')])
		appendFileSync(state.paths.sessionLog({ sessionId: damaged }), '{"not":"a record"}\n')

		const rows = await host['namzu/conversations/list']()
		expect(rows).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: sound }),
				expect.objectContaining({ id: damaged, title: 'Words before the damage' }),
			]),
		)
		await expect(host['namzu/conversations/history']({ sessionId: damaged })).rejects.toThrow()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('requires exact affirmative folder trust before reading conversations', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	expect(host['namzu/project/status']()).toMatchObject({ trusted: false })
	await expect(host['namzu/conversations/list']()).rejects.toThrow('Trust this folder')
	await expect(
		host['namzu/conversations/history']({ sessionId: generateSessionId() }),
	).rejects.toThrow('Trust this folder')
	await expect(host['namzu/project/trust']({ confirmed: true, cwd: root })).rejects.toThrow(
		'does not match',
	)
	await expect(host['namzu/conversations/list']()).rejects.toThrow('Trust this folder')
	expect(await host['namzu/project/trust']({ confirmed: true, cwd })).toMatchObject({
		trusted: true,
	})
	expect(await host['namzu/conversations/list']()).toEqual([])
	await owner.close()
})

it('untrusts exactly the confirmed folder and leaves the host unable to read its conversations', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	expect(() => host['namzu/project/untrust']({ confirmed: true, cwd: root })).toThrow(
		'does not match',
	)
	expect(() => host['namzu/project/untrust']({ cwd })).toThrow('does not match')
	expect(host['namzu/project/untrust']({ confirmed: true, cwd })).toMatchObject({
		removed: true,
		trusted: false,
	})
	await expect(host['namzu/conversations/list']()).rejects.toThrow('Trust this folder')
	expect(host['namzu/project/untrust']({ confirmed: true, cwd })).toMatchObject({
		removed: false,
		trusted: false,
	})
	await owner.close()
})

it('restores only the owned durable task list without leaking private planning fields', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	await expect(host['namzu/tasks/list']({ sessionId: generateSessionId() })).rejects.toThrow(
		'Trust this folder',
	)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const taskStore = new DiskTaskStore({
			paths: state.paths,
			session: { sessionId },
			tenantId: state.tenantId,
		})
		const failed = await taskStore.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Source unavailable',
			owner: 'Researcher',
			description: 'PRIVATE_DESCRIPTION',
			metadata: { secret: 'PRIVATE_METADATA' },
		})
		await taskStore.update(failed.id, { status: 'failed' })
		const next = await taskStore.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Decide next step',
		})
		await taskStore.block(failed.id, next.id)
		await taskStore.create({
			sessionId,
			turnId: generateTurnId(),
			tenantId: generateTenantId(),
			subject: 'OTHER_TENANT',
		})
		// A newly constructed host reads disk before any model turn has run on
		// this connection. Its task store is not the current agent's cache.
		const fresh = createDesktopHostExtensions(owner, cwd)
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		expect(await fresh['namzu/tasks/list']({ sessionId })).toEqual({
			tasks: [
				{
					taskId: failed.id,
					subject: failed.subject,
					status: 'failed',
					blockedBy: [],
					owner: 'Researcher',
				},
				{
					taskId: next.id,
					subject: next.subject,
					status: 'pending',
					blockedBy: [failed.id],
				},
			],
		})
		await taskStore.delete(next.id)
		expect((await fresh['namzu/tasks/list']({ sessionId })).tasks).toHaveLength(1)
		await expect(fresh['namzu/tasks/list']({ sessionId: generateSessionId() })).rejects.toThrow(
			'does not belong',
		)
		const foreign = join(root, 'foreign-tasks')
		mkdirSync(join(foreign, '.git'), { recursive: true })
		const foreignHost = createDesktopHostExtensions(owner, foreign)
		foreignHost['namzu/project/trust']({ confirmed: true, cwd: foreign })
		await expect(foreignHost['namzu/tasks/list']({ sessionId })).rejects.toThrow('does not belong')
		expect(indexed).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('prepares the selected provider on a real fresh ACP slot before its first journal and rejects unpublished, foreign and stopped slots', async () => {
	const foreign = join(root, 'foreign')
	mkdirSync(foreign)
	const presenter = createToolPresenter(new ToolManager({ toolsets: [], messages: () => [] }))
	const createSession = vi.fn(async (_preferences: Preferences) => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		presenter,
		close: async () => {},
		send: async function* () {
			yield { kind: 'done', stopReason: 'end_turn' } as const
		},
	}))
	const owner = createCliAcpRuntime(
		{
			config: {},
			formatter: {
				name: 'text',
				print: () => {},
				info: () => {},
				error: () => {},
			},
		},
		{
			probe: async () => ({
				preferences: {
					version: 3,
					providers: [{ id: 'anthropic' }],
					subagents: { active: [] },
				},
				detected: [
					{
						entry: PROVIDER_REGISTRY.zen,
						apiKey: 'synthetic',
						source: { kind: 'env', envName: 'OPENCODE_API_KEY' },
						alternatives: [],
					},
				],
				needsRepickReason: null,
				credentialGap: {
					providerId: 'anthropic',
					reason: 'Fixture missing provider.',
				},
			}),
			createSession,
			decideTrust: decideHeadlessTrust,
			resolveProjectContext: (ctx) => ctx,
			resolveSession: async (id) => ({ sessionId: asSessionId(id) }),
		},
	)
	let receive!: (message: MCPJsonRpcMessage) => void
	let sequence = 0
	const waiting = new Map<number, (message: MCPJsonRpcMessage) => void>()
	const transport: MCPTransport = {
		connect: async () => {},
		close: async () => {},
		isConnected: () => true,
		onMessage: (handler) => {
			receive = handler
		},
		onClose: () => {},
		onError: () => {},
		send: async (message) => {
			if (typeof message.id === 'number') {
				waiting.get(message.id)?.(message)
				waiting.delete(message.id)
			}
		},
	}
	const request = (method: string, params: Record<string, unknown> = {}) =>
		new Promise<MCPJsonRpcMessage>((resolve) => {
			const id = ++sequence
			waiting.set(id, resolve)
			receive({ jsonrpc: '2.0', id, method, params })
		})
	const host = createDesktopHostExtensions(owner, cwd, (id) => server.getSessionCwd(id))
	const server: ACPServer = new ACPServer({
		transport,
		gateway: owner.gateway,
		commands: new HostCommandRegistry(),
		presenter,
		agentInfo: { name: 'namzu', version: 'fixture' },
		extensions: host,
	})
	try {
		await server.start()
		await request('initialize', { capabilities: ['permission'] })
		await request('namzu/project/trust', { confirmed: true, cwd })
		const created = await request('session/new', { cwd })
		const sessionId = (created.result as { sessionId: string }).sessionId
		const state = await openSessions(cwd)
		try {
			expect(await state.store.getSession(asSessionId(sessionId), state.tenantId)).toBeNull()
		} finally {
			closeSessions(state)
		}
		expect(createSession).not.toHaveBeenCalled()
		expect(
			await request('namzu/providers/select', {
				sessionId,
				provider: 'zen',
				model: 'glm-5.3-flash',
			}),
		).toMatchObject({ result: { selected: true } })
		expect(await request('namzu/providers/status', { sessionId })).toMatchObject({
			result: { selected: { id: 'zen', model: 'glm-5.3-flash' } },
		})
		// No routing block here, so Auto is neither offered nor selectable, and it says why plainly.
		expect(await request('namzu/providers/status', { sessionId })).not.toHaveProperty('result.auto')
		expect(await request('namzu/providers/select_auto', { sessionId })).toMatchObject({
			error: { message: expect.stringContaining('routing block') },
		})
		expect(createSession).not.toHaveBeenCalled()
		expect(
			await request('session/prompt', {
				sessionId,
				prompt: 'Fixture prompt; no real provider.',
				cwd,
			}),
		).toMatchObject({ result: { stopReason: 'end_turn' } })
		expect(createSession.mock.calls[0]?.[0]).toMatchObject({
			providers: [{ id: 'zen', model: 'glm-5.3-flash' }],
		})
		const foreignCreated = await request('session/new', { cwd: foreign })
		const foreignId = (foreignCreated.result as { sessionId: string }).sessionId
		for (const id of [foreignId, fixtureUuid('unpublished-native-session')])
			expect(
				await request('namzu/providers/select', {
					sessionId: id,
					provider: 'zen',
					model: 'glm-5.3-flash',
				}),
			).toMatchObject({
				error: {
					message: 'This conversation does not belong to this project.',
				},
			})
		await server.stop()
		await expect(host['namzu/providers/status']({ sessionId })).rejects.toThrow('does not belong')
	} finally {
		await server.stop()
		await owner.close()
	}
})
it('reads fresh journal history without opening the installation index, while listing remains indexed', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const indexed = vi.spyOn(sdk, 'openSessionIndex')
	const opened = vi.spyOn(sessionStorage, 'openSessionScope')
	try {
		expect(
			withoutJournalMetadata((await host['namzu/conversations/history']({ sessionId })).messages),
		).toContainEqual({
			role: 'user',
			text: 'Stored request',
		})
		await recordTurn(state, sessionId, [createUserMessage('Newer durable message')])
		expect(
			(await host['namzu/conversations/history']({ sessionId })).messages.at(-1),
		).toMatchObject({
			role: 'user',
			text: 'Newer durable message',
		})
		expect(opened).toHaveBeenCalledTimes(2)
		expect(indexed).not.toHaveBeenCalled()
		expect(await host['namzu/conversations/list']()).toContainEqual(
			expect.objectContaining({ id: sessionId }),
		)
		expect(indexed).toHaveBeenCalledTimes(1)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives an idle conversation for an app that does not ask for names, without an empty row', async () => {
	writeFileSync(join(root, 'state', 'config.yaml'), 'archiveInactive: 7d\n')
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 24 * 60 * 60 * 1000)
		// An older app reads every row as a conversation to draw, so it gets none for the swept one.
		expect(await host['namzu/conversations/list']()).toEqual([])
		expect(
			(await host['namzu/conversations/archived']()).map((row: { id: string }) => row.id),
		).toContain(sessionId)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives an idle conversation when it lists, and names it so the app drops its row', async () => {
	writeFileSync(join(root, 'state', 'config.yaml'), 'archiveInactive: 7d\n')
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		// Three days on: not idle long enough, so the row is an ordinary row.
		const now = Date.now()
		const clock = vi.spyOn(Date, 'now')
		clock.mockReturnValue(now + 3 * 24 * 60 * 60 * 1000)
		expect(await host['namzu/conversations/list']()).toContainEqual(
			expect.objectContaining({ id: sessionId, title: expect.any(String) }),
		)
		// Eight days on: archived, and listed only as a name with the mark for an app that asks.
		clock.mockReturnValue(now + 8 * 24 * 60 * 60 * 1000)
		expect(await host['namzu/conversations/list']({ protect: [sessionId] })).toContainEqual(
			expect.objectContaining({ id: sessionId, title: expect.any(String) }),
		)
		const rows = await host['namzu/conversations/list']({ idleArchivedRows: true })
		expect(rows).toEqual([{ id: sessionId, idleArchived: true }])
		expect(
			(await host['namzu/conversations/archived']()).map((row: { id: string }) => row.id),
		).toContain(sessionId)
		expect(await host['namzu/conversations/list']({ archivedDraftIds: [sessionId] })).toEqual([])
		rmSync(state.paths.sessionLog({ sessionId }))
		expect(await host['namzu/conversations/list']({ archivedDraftIds: [sessionId] })).toEqual([
			{ id: sessionId, archivedDraftMissing: true },
		])
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('offers a name made from what the person typed, and saves none', async () => {
	const suggestTitle = vi.fn(async (_id: string, _words: string) => 'Stored request name')
	const owner = Object.assign(runtime(), { suggestTitle })
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		expect(await host['namzu/conversations/title/suggest']({ sessionId })).toEqual({
			title: 'Stored request name',
		})
		expect(suggestTitle).toHaveBeenCalledWith(sessionId, 'Stored request', expect.anything())
		expect((await sessionStorage.titlesOf(state, sessionId)).named).toBeUndefined()
		await expect(
			host['namzu/conversations/title/suggest']({ sessionId, title: 'x' }),
		).rejects.toThrow('Invalid title suggestion request.')
		suggestTitle.mockResolvedValueOnce(undefined as never)
		expect(await host['namzu/conversations/title/suggest']({ sessionId })).toEqual({ title: null })
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives an idle conversation older than every row an asking app is shown', async () => {
	writeFileSync(join(root, 'state', 'config.yaml'), 'archiveInactive: 7d\n')
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	vi.useFakeTimers({ toFake: ['Date'] })
	vi.setSystemTime(Date.now() - 30 * 24 * 60 * 60 * 1000)
	const old = await seeded('The oldest request')
	vi.useRealTimers()
	const opened = [old.state]
	try {
		for (let index = 0; index < 100; index++) opened.push((await seeded()).state)
		const rows = await host['namzu/conversations/list']({ moreRow: true, idleArchivedRows: true })
		expect(rows).toContainEqual({ id: old.sessionId, idleArchived: true })
		expect(rows.filter((row) => 'title' in row)).toHaveLength(100)
	} finally {
		for (const state of opened) closeSessions(state)
		await owner.close()
	}
	// A hundred and one logs are written and read on real disks.
}, 30_000)

it('renames a conversation at once, and keeps the name for the end of a running reply instead of refusing it', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		// No reply is running: the name is written.
		expect(await host['namzu/conversations/rename']({ sessionId, title: ' Written now ' })).toEqual(
			{
				title: 'Written now',
			},
		)
		expect(await sessionStorage.titlesOf(state, sessionId)).toMatchObject({ named: 'Written now' })
		// A reply is running: the log belongs to it, so the runtime keeps the name and nothing is written.
		const held: [string, string][] = []
		owner.holdName = (id, title) => {
			held.push([id, title])
			return true
		}
		expect(await host['namzu/conversations/rename']({ sessionId, title: 'Held name' })).toEqual({
			title: 'Held name',
		})
		expect(held).toEqual([[sessionId, 'Held name']])
		expect(await sessionStorage.titlesOf(state, sessionId)).toMatchObject({
			named: 'Written now',
		})
		// Clearing the name while a reply runs answers the name shown now.
		expect(await host['namzu/conversations/rename']({ sessionId, title: '' })).toEqual({
			title: 'Written now',
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('keeps a name given before the first reply has written the conversation, instead of refusing it', async () => {
	const owner = runtime()
	// A new conversation is known to the connection before its journal has a first record.
	const host = createDesktopHostExtensions(owner, cwd, () => cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const sessionId = generateSessionId()
	try {
		expect(await host['namzu/conversations/rename']({ sessionId, title: 'Named early' })).toEqual({
			title: 'Named early',
		})
		const kept = () =>
			JSON.parse(readFileSync(join(root, 'state', 'pending-session-names.json'), 'utf8'))
		expect(kept()[sessionId]).toMatchObject({ title: 'Named early' })
		// The name cleared again before anything was written: the cleared one is what is kept.
		expect(await host['namzu/conversations/rename']({ sessionId, title: '' })).toEqual({
			title: '',
		})
		expect(kept()[sessionId]).toMatchObject({ title: '' })
	} finally {
		await owner.close()
	}
})

it('keeps the work of turns the person did not open: a hidden starter anchors each one and no message of theirs is invented', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const calls = [
		{
			id: fixtureUuid('wake-bash-call'),
			type: 'function' as const,
			function: { name: 'bash', arguments: '{"command":"wc -w note.txt"}' },
		},
	]
	const wake = (text: string) =>
		createUserMessage(text, undefined, { type: 'runtime-context', kind: 'task-completion' })
	const toolRecords = [
		{ type: 'tool_executing', toolUseId: calls[0]!.id, toolName: 'bash', input: {} },
		{
			type: 'tool_completed',
			toolUseId: calls[0]!.id,
			toolName: 'bash',
			result: 'ok',
			isError: false,
			durationMs: 5,
		},
	]
	try {
		const opening = await recordTurn(state, sessionId, [
			createUserMessage('Opening the project chat.', undefined, {
				type: 'runtime-context',
				kind: 'turn-context',
			}),
			createAssistantMessage('Hello, what shall we do?'),
		])
		const typed = await recordTurn(state, sessionId, [
			createUserMessage('Write two threads.'),
			createAssistantMessage('Started both.'),
		])
		const reportOne = await recordTurn(state, sessionId, [
			wake('A thread reported: the poem is done.'),
			createAssistantMessage('The poem is ready.'),
		])
		const reportTwo = await recordTurn(
			state,
			sessionId,
			[
				wake('A thread reported: the note is done.'),
				createAssistantMessage("I'll verify the note.", calls),
				createToolMessage('12', calls[0]!.id),
				createAssistantMessage('The note has twelve words.'),
			],
			{ records: toolRecords },
		)
		const history = await host['namzu/conversations/history']({ sessionId })
		// Only the typed message is the person's; the other starters are hidden rows with no text.
		expect(
			history.messages.map((row: { role: string; text: string; hidden?: true }) => [
				row.role,
				row.hidden === true ? '(hidden)' : row.text,
			]),
		).toEqual([
			['user', '(hidden)'],
			['assistant', 'Hello, what shall we do?'],
			['user', 'Write two threads.'],
			['assistant', 'Started both.'],
			['user', '(hidden)'],
			['assistant', 'The poem is ready.'],
			['user', '(hidden)'],
			['assistant', "I'll verify the note."],
			['assistant', 'The note has twelve words.'],
		])
		expect(JSON.stringify(history.messages)).not.toContain('A thread reported')
		// A hidden starter carries no fork position and the narration before a tool is commentary.
		expect(history.messages[0]).not.toHaveProperty('userOrdinal')
		expect(history.messages[7]).toMatchObject({ phase: 'commentary' })
		expect(history.messages[8]?.phase).toBeUndefined()
		// Every turn has work, the wake turn its tool row, none was dropped for lacking a shown prompt.
		expect(history.work!.turns.map((turn: { turnId: string }) => turn.turnId)).toEqual([
			opening,
			typed,
			reportOne,
			reportTwo,
		])
		expect(history.work!.tools).toMatchObject([{ turnId: reportTwo, name: 'bash' }])
		expect(history.work!.messages).toHaveLength(9)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('omits tool-only assistant history without truncating text, media placeholders or model replay', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const calls = [
		{
			id: fixtureUuid('history-tool-only-call'),
			type: 'function' as const,
			function: { name: 'fixture_read', arguments: '{}' },
		},
	]
	const toolOnly = createAssistantMessage(null, calls, undefined, undefined, {
		type: 'model',
		providerId: 'mock',
		model: 'mock',
		chainIndex: 0,
	})
	const narration = createAssistantMessage('Checking the requested file.', calls)
	// Earlier/imported user-media records may have null content. The durable
	// record codec admits these bodies, though today's user constructor takes text.
	const media = {
		role: 'user',
		content: null,
		attachments: [{ data: 'AA==', mediaType: 'image/png' }],
	} as unknown as Message
	try {
		await recordTurn(state, sessionId, [
			createUserMessage('Check this file.'),
			toolOnly,
			createToolMessage('File content.', calls[0]!.id),
			narration,
			media,
			createAssistantMessage(null),
			createAssistantMessage('The file is ready.'),
		])
		const original = await loadConversation(state, sessionId)
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		expect(await host['namzu/conversations/history']({ sessionId })).toMatchObject({
			messages: [
				{ role: 'user', text: 'Check this file.' },
				{ role: 'assistant', text: 'Checking the requested file.' },
				{ role: 'user', text: '[Media message]' },
				{ role: 'assistant', text: '[Media message]' },
				{ role: 'assistant', text: 'The file is ready.' },
			],
			partial: false,
		})
		expect(indexed).not.toHaveBeenCalled()
		expect(await loadConversation(state, sessionId)).toEqual(original)
		expect(original).toContainEqual(expect.objectContaining(toolOnly))
		expect(original).toContainEqual(expect.objectContaining(narration))
		expect(original).toContainEqual(expect.objectContaining({ role: 'tool' }))
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('restores only proven commentary and final phases from a fresh ordinary journal read', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const commentary = {
		...createAssistantMessage('Checking the file.'),
		textParts: [
			{
				id: 'progress',
				text: 'Checking the file.',
				phase: 'commentary' as const,
			},
		],
	}
	const final = {
		...createAssistantMessage('Ready.'),
		textParts: [{ id: 'answer', text: 'Ready.', phase: 'final_answer' as const }],
	}
	const mixed = {
		...createAssistantMessage('Selected answer.'),
		textParts: [
			{
				id: 'mixed-progress',
				text: 'More work.',
				phase: 'commentary' as const,
			},
			{
				id: 'mixed-answer',
				text: 'Selected answer.',
				phase: 'final_answer' as const,
			},
		],
	}
	const ambiguous = {
		...createAssistantMessage('Commentary.\n\nUnphased.'),
		textParts: [
			{
				id: 'ambiguous-progress',
				text: 'Commentary.',
				phase: 'commentary' as const,
			},
			{ id: 'ambiguous-other', text: 'Unphased.' },
		],
	}
	const revised = {
		...createAssistantMessage('Revised answer.'),
		textParts: [{ id: 'old-answer', text: 'Old answer.', phase: 'final_answer' as const }],
	}
	try {
		await recordTurn(state, sessionId, [
			createUserMessage('Review the file.'),
			commentary,
			final,
			mixed,
			createAssistantMessage('Legacy answer.'),
			ambiguous,
			revised,
		])
		const original = await loadConversation(state, sessionId)
		const fresh = createDesktopHostExtensions(owner, cwd)
		expect(await fresh['namzu/conversations/history']({ sessionId })).toMatchObject({
			messages: [
				{ role: 'user', text: 'Review the file.' },
				{ role: 'assistant', text: 'Checking the file.', phase: 'commentary' },
				{ role: 'assistant', text: 'Ready.', phase: 'final_answer' },
				{ role: 'assistant', text: 'Selected answer.', phase: 'final_answer' },
				{ role: 'assistant', text: 'Legacy answer.' },
				{ role: 'assistant', text: 'Commentary.\n\nUnphased.' },
				{ role: 'assistant', text: 'Revised answer.' },
			],
			partial: false,
		})
		expect(await loadConversation(state, sessionId)).toEqual(original)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('keeps the Pal history filter unchanged while ordinary phase metadata is available', async () => {
	const pal = createPal({ name: 'Private commentary fixture' })
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, pal.workspace)
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const state = await openSessions(pal.workspace)
	try {
		await recordTurn(state, sessionId, [
			createUserMessage('Report the result.'),
			{
				...createAssistantMessage('Private progress.'),
				textParts: [{ id: 'progress', text: 'Private progress.', phase: 'commentary' }],
			},
			{
				...createAssistantMessage('Public result.'),
				textParts: [
					{
						id: 'more-progress',
						text: 'More private progress.',
						phase: 'commentary',
					},
					{ id: 'answer', text: 'Public result.', phase: 'final_answer' },
				],
			},
		])
		const history = await host['namzu/conversations/history']({ sessionId })
		expect(withoutJournalMetadata(history.messages)).toEqual([
			{ role: 'user', text: 'Report the result.' },
			{ role: 'assistant', text: 'Public result.' },
		])
		expect(history.partial).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('keeps an uncommitted stopped reply out of Pal history', async () => {
	const pal = createPal({ name: 'Stopped reply fixture' })
	const owner = runtime()
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const state = await openSessions(pal.workspace)
	const log = sessionStorage.openConversationLog(state, sessionId)
	const lease = await log.claim({ holder: 'test:pal-stopped', ttlMs: 30_000 })
	if (!lease) throw new Error('fixture could not lease the Pal journal')
	try {
		const turnId = generateTurnId()
		const userMessageId = generateMessageId()
		await log.beginTurn(lease, {
			turnId,
			userMessageId,
			config: { model: 'fixture', tokenBudget: 100_000, timeoutMs: 30_000 },
		})
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId: userMessageId,
			role: 'user',
			kind: 'prompt',
			content: createUserMessage('Stop me'),
		})
		const messageId = generateMessageId()
		await log.append(lease, {
			type: 'message_started',
			turnId,
			iteration: 1,
			messageId,
		})
		await log.append(lease, {
			type: 'message_completed',
			turnId,
			iteration: 1,
			messageId,
			content: 'Stopped partial.',
			stopReason: 'cancelled',
		})
	} finally {
		await log.release(lease)
	}
	try {
		const history = await createDesktopHostExtensions(owner, pal.workspace)[
			'namzu/conversations/history'
		]({ sessionId })
		expect(history.messages.map((row: { text: string }) => row.text)).toEqual(['Stop me'])
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('restores completed Pal replies but omits only unchanged, journal-proven cancelled partials', async () => {
	const pal = createPal({ name: 'Interrupted reply fixture' })
	const owner = runtime()
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const state = await openSessions(pal.workspace)
	const log = sessionStorage.openConversationLog(state, sessionId)
	const lease = await log.claim({ holder: 'test:pal-history', ttlMs: 30_000 })
	if (!lease) throw new Error('fixture could not lease the Pal journal')
	const settlement = (
		status: 'cancelled' | 'failed',
		resultMessageId: ReturnType<typeof generateMessageId>,
	) => ({
		status,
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
		resultMessageId,
		resultSource: 'model' as const,
		abandonedTaskIds: [],
		abandonedJobIds: [],
	})
	const begin = async (prompt: string) => {
		const turnId = generateTurnId()
		const userMessageId = generateMessageId()
		await log.beginTurn(lease, {
			turnId,
			userMessageId,
			config: { model: 'fixture', tokenBudget: 100_000, timeoutMs: 30_000 },
		})
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId: userMessageId,
			role: 'user',
			kind: 'prompt',
			content: createUserMessage(prompt),
		})
		return turnId
	}
	const reply = async (
		turnId: ReturnType<typeof generateTurnId>,
		content: string,
		stopReason: 'end_turn' | 'cancelled',
	) => {
		const messageId = generateMessageId()
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId,
			role: 'assistant',
			content: createAssistantMessage(content),
		})
		await log.append(lease, {
			type: 'message_completed',
			turnId,
			iteration: 0,
			messageId,
			content,
			stopReason,
		})
		return messageId
	}
	try {
		const interrupted = await begin('First task')
		await reply(interrupted, 'Completed before interruption.', 'end_turn')
		const partial = await reply(interrupted, 'Unfinished partial.', 'cancelled')
		await log.append(lease, {
			type: 'turn_completed',
			turnId: interrupted,
			result: 'Unfinished partial.',
			stopReason: 'cancelled',
			settlement: settlement('cancelled', partial),
		})

		const failed = await begin('Second task')
		const retained = await reply(failed, 'Completed before failure.', 'end_turn')
		await log.append(lease, {
			type: 'turn_failed',
			turnId: failed,
			error: 'Native turn failed.',
			settlement: settlement('failed', retained),
		})

		const failedPartial = await begin('Failed partial task')
		const failedPartialId = await reply(failedPartial, 'Failed partial.', 'cancelled')
		await log.append(lease, {
			type: 'turn_failed',
			turnId: failedPartial,
			error: 'Native turn failed.',
			settlement: settlement('failed', failedPartialId),
		})

		const revised = await begin('Third task')
		const revisedId = await reply(revised, 'Original partial.', 'cancelled')
		await log.append(lease, {
			type: 'turn_failed',
			turnId: revised,
			error: 'Native turn failed.',
			settlement: settlement('failed', revisedId),
		})
		await log.append(lease, {
			type: 'message_replaced',
			targetMessageId: revisedId,
			content: createAssistantMessage('Revised delivered answer.'),
			reason: 'history-repair',
		})
	} finally {
		await log.release(lease)
	}
	try {
		await recordTurn(
			state,
			sessionId,
			[createUserMessage('Legacy task'), createAssistantMessage('Legacy partial.')],
			{ status: 'failed' },
		)
		const original = await loadConversation(state, sessionId)
		expect(
			original.filter((message) => message.role === 'assistant').map((message) => message.content),
		).toEqual([
			'Completed before interruption.',
			'Unfinished partial.',
			'Completed before failure.',
			'Failed partial.',
			'Revised delivered answer.',
			'Legacy partial.',
		])
		const fresh = createDesktopHostExtensions(owner, pal.workspace)
		const history = await fresh['namzu/conversations/history']({ sessionId })
		expect(withoutJournalMetadata(history.messages)).toEqual([
			{ role: 'user', text: 'First task' },
			{ role: 'assistant', text: 'Completed before interruption.' },
			{ role: 'user', text: 'Second task' },
			{ role: 'assistant', text: 'Completed before failure.' },
			{ role: 'user', text: 'Failed partial task' },
			{ role: 'user', text: 'Third task' },
			{ role: 'assistant', text: 'Revised delivered answer.' },
			{ role: 'user', text: 'Legacy task' },
			{ role: 'assistant', text: 'Legacy partial.' },
		])
		expect(history.partial).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('refuses history if the captured folder trust is revoked while preparing its scope', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const actualOpen = sessionStorage.openSessionScope
	const catalogRead = vi.fn()
	vi.spyOn(sessionStorage, 'openSessionScope').mockImplementation(async (...args) => {
		const scope = await actualOpen(...args)
		writeFileSync(join(scope.root, 'trust.json'), JSON.stringify({ version: 1, trusted: [] }))
		const get = scope.store.ownsSession.bind(scope.store)
		scope.store.ownsSession = (...lookup) => {
			catalogRead()
			return get(...lookup)
		}
		return scope
	})
	try {
		await expect(host['namzu/conversations/history']({ sessionId })).rejects.toThrow(
			'Trust this folder',
		)
		expect(catalogRead).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('authorizes and reads history through one state if the application home changes during lookup', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const replacementHome = join(root, 'replacement-history-state')
	mkdirSync(replacementHome)
	vi.stubEnv('NAMZU_HOME', replacementHome)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const replacement = await seeded('PRIVATE_REPLACEMENT_HISTORY', sessionId)
	vi.stubEnv('NAMZU_HOME', state.root)
	const actualOpen = sessionStorage.openSessionScope
	const opened = vi
		.spyOn(sessionStorage, 'openSessionScope')
		.mockImplementation(async (...args) => {
			const selected = await actualOpen(...args)
			const get = selected.store.ownsSession.bind(selected.store)
			selected.store.ownsSession = async (...lookup) => {
				const result = await get(...lookup)
				vi.stubEnv('NAMZU_HOME', replacementHome)
				return result
			}
			return selected
		})
	try {
		expect(await host['namzu/conversations/history']({ sessionId })).toMatchObject({
			partial: false,
			messages: [
				{ role: 'user', text: 'Stored request' },
				{ role: 'assistant', text: 'Stored answer' },
			],
		})
		expect(opened).toHaveBeenCalledTimes(1)
	} finally {
		vi.stubEnv('NAMZU_HOME', state.root)
		closeSessions(replacement.state)
		closeSessions(state)
		await owner.close()
	}
})

it.each(['tenant', 'project'] as const)(
	'refuses history whose real journal names a different %s',
	async (scope) => {
		const owner = runtime()
		const host = createDesktopHostExtensions(owner, cwd)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const state = await openSessions(cwd)
		try {
			const wrongScope =
				scope === 'tenant'
					? { ...state, tenantId: generateTenantId() }
					: { ...state, projectId: generateProjectId() }
			const sessionId = await startConversation(wrongScope)
			const opened = vi.spyOn(sessionStorage, 'openSessionScope')
			await expect(host['namzu/conversations/history']({ sessionId })).rejects.toThrow(
				/does not belong/,
			)
			expect(opened).toHaveBeenCalledTimes(1)
		} finally {
			closeSessions(state)
			await owner.close()
		}
	},
)

it('refuses a corrupt history instead of returning its readable prefix', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		appendFileSync(state.paths.sessionLog({ sessionId }), '{PRIVATE_BROKEN_RECORD}\n')
		const opened = vi.spyOn(sessionStorage, 'openSessionScope')
		await expect(host['namzu/conversations/history']({ sessionId })).rejects.toThrow()
		expect(opened).toHaveBeenCalledTimes(1)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it("refuses durable Pal history without that Pal's claim", async () => {
	const pal = createPal({ name: 'History ownership fixture' })
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, pal.workspace)
	const state = await openSessions(pal.workspace)
	try {
		const sessionId = await startConversation(state)
		const opened = vi.spyOn(sessionStorage, 'openSessionScope')
		await expect(host['namzu/conversations/history']({ sessionId })).rejects.toThrow(
			'This conversation is not claimed by this Pal.',
		)
		expect(opened).toHaveBeenCalledTimes(1)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('forks before the selected prompt and refuses stale or malformed requests before creating a log', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded('First prompt')
	const fork = host['namzu/conversations/fork']
	try {
		for (const prompt of ['Second prompt', 'Third prompt']) {
			await recordTurn(state, sessionId, [
				createUserMessage(prompt),
				createAssistantMessage(`Reply to ${prompt}`),
			])
		}
		const source = await loadConversation(state, sessionId)
		const empty = await fork({ sessionId, userOrdinal: 0, expectedText: 'First prompt' })
		expect(await loadConversation(state, asSessionId(empty.id))).toEqual([])
		const prefix = await fork({ sessionId, userOrdinal: 2, expectedText: 'Third prompt' })
		const messages = await loadConversation(state, asSessionId(prefix.id))
		expect(messages.map((message) => [message.role, message.content])).toEqual(
			source.slice(0, 4).map((message) => [message.role, message.content]),
		)

		const forkHistory = await host['namzu/conversations/history']({
			sessionId: prefix.id,
			includeForkPositions: true,
		})
		expect(forkHistory.messages[2]).toMatchObject({
			messageId: expect.stringMatching(/^summary:1:/),
			text: 'Second prompt',
			userOrdinal: 1,
		})

		const directory = dirname(state.paths.sessionLog({ sessionId }))
		const before = readdirSync(directory).sort()
		await expect(fork({ sessionId, userOrdinal: 2, expectedText: 'Old prompt' })).rejects.toThrow(
			'The conversation changed after the prompt was selected.',
		)
		for (const params of [
			{ userOrdinal: 0 },
			{ expectedText: 'First prompt' },
			{ userOrdinal: -1, expectedText: 'First prompt' },
			{ userOrdinal: 0, expectedText: 'First prompt', extra: true },
		]) {
			await expect(fork({ sessionId, ...params })).rejects.toThrow(
				'Invalid conversation fork request.',
			)
		}
		expect(readdirSync(directory).sort()).toEqual(before)
		expect(await loadConversation(state, sessionId)).toEqual(source)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('loads durable history through the CLI gateway and refuses another project or archived writer', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		const loaded = await owner.gateway.load?.(sessionId, cwd)
		expect(JSON.stringify(loaded)).toContain('Stored request')
		expect(JSON.stringify(loaded)).toContain('Stored answer')
		const projection = await host['namzu/conversations/history']({ sessionId })
		expect(projection).toMatchObject({
			partial: false,
			messages: [
				{ role: 'user', text: 'Stored request' },
				{ role: 'assistant', text: 'Stored answer' },
			],
		})
		const foreign = join(root, 'foreign')
		mkdirSync(join(foreign, '.git'), { recursive: true })
		createDesktopHostExtensions(owner, foreign)['namzu/project/trust']({
			confirmed: true,
			cwd: foreign,
		})
		await expect(owner.gateway.load?.(sessionId, foreign)).rejects.toThrow()
		await expect(
			createDesktopHostExtensions(owner, foreign)['namzu/conversations/history']({ sessionId }),
		).rejects.toThrow()
		expect(indexed).not.toHaveBeenCalled()
		await archiveConversation(state, sessionId)
		await expect(owner.gateway.load?.(sessionId, cwd)).rejects.toThrow(/archived/)
		expect(await host['namzu/conversations/history']({ sessionId })).toEqual(projection)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('marks history partial when a single message exceeds the display ceiling', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded('x'.repeat(40_000))
	try {
		const result = await host['namzu/conversations/history']({ sessionId })
		expect(result.partial).toBe(true)
		expect(result.messages[0]?.text).toHaveLength(32_000)
		expect(result.messages[1]?.text).toBe('Stored answer')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('reads fresh retry eligibility without an index or a model runtime', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd, undefined, vi.fn())
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const f = await providerPaused(state)
	const indexed = vi.spyOn(sdk, 'openSessionIndex')
	try {
		expect(await owner.providerRetryStatus!(f.sessionId, cwd)).toEqual({
			closable: true,
			notice: expect.stringContaining('restore the approval settings'),
		})
		expect(await host['namzu/sessions/retry-status']!({ sessionId: f.sessionId })).toEqual({
			closable: true,
			notice: expect.stringContaining('restore the approval settings'),
		})
		const lease = await f.log.claim({
			holder: 'fresh-retry-read',
			ttlMs: 60_000,
		})
		if (!lease) throw new Error('Fixture writer unavailable')
		try {
			await f.log.append(lease, {
				type: 'turn_resuming',
				turnId: f.turnId,
				fromCheckpointId: f.checkpointId,
			})
			// While something writes it, the continued reply is one to wait for.
			expect(await host['namzu/sessions/retry-status']!({ sessionId: f.sessionId })).toEqual({
				notice: expect.stringContaining('active turn to settle'),
			})
		} finally {
			await f.log.release(lease)
		}
		// Cut off with nobody writing it, it is closed like any other cut reply.
		expect(await host['namzu/sessions/retry-status']!({ sessionId: f.sessionId })).toEqual({})
		expect(await f.log.activeTurn()).toBeNull()
		expect(indexed).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('keeps retry authorization, trust and status in the captured application home', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd, undefined, vi.fn())
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const f = await providerPaused(state)
	const replacementHome = join(root, 'replacement-retry-state')
	mkdirSync(replacementHome)
	vi.stubEnv('NAMZU_HOME', replacementHome)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const replacement = await seeded('Replacement complete conversation', f.sessionId)
	vi.stubEnv('NAMZU_HOME', state.root)
	const actualOpen = sessionStorage.openSessionScope
	const opened = vi
		.spyOn(sessionStorage, 'openSessionScope')
		.mockImplementation(async (...args) => {
			const scope = await actualOpen(...args)
			const get = scope.store.ownsSession.bind(scope.store)
			scope.store.ownsSession = async (...lookup) => {
				const result = await get(...lookup)
				vi.stubEnv('NAMZU_HOME', replacementHome)
				return result
			}
			return scope
		})
	const indexed = vi.spyOn(sdk, 'openSessionIndex')
	try {
		expect(await host['namzu/sessions/retry-status']!({ sessionId: f.sessionId })).toEqual({
			closable: true,
			notice: expect.stringContaining('restore the approval settings'),
		})
		expect(opened).toHaveBeenCalledTimes(1)
		expect(indexed).not.toHaveBeenCalled()
	} finally {
		vi.stubEnv('NAMZU_HOME', state.root)
		closeSessions(replacement.state)
		closeSessions(state)
		await owner.close()
	}
})

it('refuses a foreign authenticated retry scope and revoked captured trust', async () => {
	const readRetryStatus = vi.fn(async () => ({}))
	const owner = runtime({ readRetryStatus })
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const foreign = join(root, 'foreign-retry')
	mkdirSync(join(foreign, '.git'), { recursive: true })
	const other = await sessionStorage.openSessionScope(foreign)
	try {
		await expect(owner.providerRetryStatus!(sessionId, cwd, other)).rejects.toThrow(
			'belongs to a different project',
		)
		const scope = await sessionStorage.openSessionScope(cwd)
		writeFileSync(join(scope.root, 'trust.json'), JSON.stringify({ version: 1, trusted: [] }))
		await expect(owner.providerRetryStatus!(sessionId, cwd, scope)).rejects.toThrow(/Trust|trusted/)
		expect(readRetryStatus).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it.each(['load', 'retry'] as const)(
	'keeps direct %s in its original home when resolving the session changes ambient state',
	async (operation) => {
		const owner = runtime({
			resolveSession: async (id) => {
				vi.stubEnv('NAMZU_HOME', replacementHome)
				return { sessionId: asSessionId(id) }
			},
		})
		const host = createDesktopHostExtensions(owner, cwd)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const state = await openSessions(cwd)
		const f = await providerPaused(state)
		const replacementHome = join(root, 'direct-read-replacement')
		mkdirSync(replacementHome)
		vi.stubEnv('NAMZU_HOME', replacementHome)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const replacement = await seeded('Replacement completed request', f.sessionId)
		vi.stubEnv('NAMZU_HOME', state.root)
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		try {
			if (operation === 'load') {
				const loaded = JSON.stringify(await owner.gateway.load!(f.sessionId, cwd))
				expect(loaded).toContain('Continue the original robot task')
				expect(loaded).not.toContain('Replacement completed request')
			} else {
				expect(await owner.providerRetryStatus!(f.sessionId, cwd)).toEqual({
					closable: true,
					notice: expect.stringContaining('restore the approval settings'),
				})
			}
			expect(indexed).not.toHaveBeenCalled()
		} finally {
			vi.stubEnv('NAMZU_HOME', state.root)
			closeSessions(replacement.state)
			closeSessions(state)
			await owner.close()
		}
	},
)

it.each(['load', 'retry'] as const)(
	'refuses direct %s when captured trust is revoked during scope preparation',
	async (operation) => {
		const binding = vi.fn(async () => null)
		const readRetryStatus = vi.fn(async () => ({}))
		const owner = runtime({
			palBinding: binding,
			readRetryStatus,
			openSessionScope: async (...args) => {
				const scope = await sessionStorage.openSessionScope(...args)
				writeFileSync(join(scope.root, 'trust.json'), JSON.stringify({ version: 1, trusted: [] }))
				return scope
			},
		})
		createDesktopHostExtensions(owner, cwd)['namzu/project/trust']({
			confirmed: true,
			cwd,
		})
		const { state, sessionId } = await seeded()
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		try {
			await expect(
				operation === 'load'
					? owner.gateway.load!(sessionId, cwd)
					: owner.providerRetryStatus!(sessionId, cwd),
			).rejects.toThrow(/Trust|trusted/)
			expect(binding).not.toHaveBeenCalled()
			expect(readRetryStatus).not.toHaveBeenCalled()
			expect(indexed).not.toHaveBeenCalled()
		} finally {
			closeSessions(state)
			await owner.close()
		}
	},
)

it('preserves an embedding storage seam until an explicit direct-read seam replaces it', async () => {
	const { state, sessionId } = await seeded()
	const legacyOpen = vi.fn((directory: string) =>
		openSessions(directory, { stateRoot: state.root }),
	)
	const owner = runtime({ openSessions: legacyOpen })
	createDesktopHostExtensions(owner, cwd)['namzu/project/trust']({
		confirmed: true,
		cwd,
	})
	const read = vi.fn((directory: string) =>
		sessionStorage.openSessionScope(directory, { stateRoot: state.root }),
	)
	const direct = runtime({ openSessions: legacyOpen, openSessionScope: read })
	try {
		expect(await owner.gateway.load!(sessionId, cwd)).toHaveLength(2)
		expect(legacyOpen).toHaveBeenCalledTimes(1)
		const indexed = vi.spyOn(sdk, 'openSessionIndex')
		expect(await direct.gateway.load!(sessionId, cwd)).toHaveLength(2)
		expect(read).toHaveBeenCalledTimes(1)
		expect(legacyOpen).toHaveBeenCalledTimes(1)
		expect(indexed).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
		await direct.close()
	}
})

it('restores Pal delivered replies from the admitted home while retaining private narration in its journal', async () => {
	const pal = createPal({ name: 'Chat fixture' })
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, pal.workspace)
	const state = await openSessions(pal.workspace)
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	try {
		await drainQuery({
			provider: new MockLLMProvider({
				turns: [
					{
						text: 'Internal pre-tool narration',
						toolCalls: [{ name: 'fixture_guest', args: { path: 'fixture.txt' } }],
					},
					{ text: 'Your requested result is ready.' },
				],
			}),
			messages: [createUserMessage('Prepare the result')],
			toolsets: [
				toolset('fixture', [
					{
						...getBuiltinTools().find((tool) => tool.name === 'read')!,
						name: 'fixture_guest',
						description: 'Fixture operation',
						execute: async () => ({ success: true, output: 'Completed' }),
					},
				]),
			],
			agentId: 'fixture',
			agentName: pal.name,
			sessionLog: DiskSessionLog.at(state.paths, { sessionId }),
			sessionId,
			tenantId: state.tenantId,
			projectId: state.projectId,
			topicId: state.topicId,
			turnConfig: {
				model: 'mock',
				maxIterations: 3,
				tokenBudget: 100_000,
				timeoutMs: 30_000,
			},
		})
		const replacementHome = join(root, 'replacement-pal-history-state')
		mkdirSync(replacementHome)
		vi.stubEnv('NAMZU_HOME', replacementHome)
		host['namzu/project/trust']({ confirmed: true, cwd: pal.workspace })
		vi.stubEnv('NAMZU_HOME', state.root)
		const actualOpen = sessionStorage.openSessionScope
		const opened = vi
			.spyOn(sessionStorage, 'openSessionScope')
			.mockImplementation(async (...args) => {
				const selected = await actualOpen(...args)
				const get = selected.store.ownsSession.bind(selected.store)
				selected.store.ownsSession = async (...lookup) => {
					const result = await get(...lookup)
					vi.stubEnv('NAMZU_HOME', replacementHome)
					return result
				}
				return selected
			})
		const projection = await host['namzu/conversations/history']({ sessionId })
		expect(withoutJournalMetadata(projection.messages)).toEqual([
			{ role: 'user', text: 'Prepare the result' },
			{ role: 'assistant', text: 'Your requested result is ready.' },
		])
		expect(projection.partial).toBe(false)
		expect(opened).toHaveBeenCalledTimes(1)
		vi.stubEnv('NAMZU_HOME', state.root)
		const original = await loadConversation(state, sessionId)
		expect(projection.messages.map((message) => message.messageId)).toEqual([
			original.find(
				(message) => message.role === 'user' && message.content === 'Prepare the result',
			)?.id,
			original.find(
				(message) =>
					message.role === 'assistant' && message.content === 'Your requested result is ready.',
			)?.id,
		])
		expect(
			original.some(
				(message) =>
					message.role === 'assistant' &&
					message.content === 'Internal pre-tool narration' &&
					message.toolCalls?.length,
			),
		).toBe(true)
		expect(original.some((message) => message.role === 'tool')).toBe(true)
	} finally {
		vi.stubEnv('NAMZU_HOME', state.root)
		closeSessions(state)
		await owner.close()
	}
})

it('persists appearance through the actual desktop ACP extensions and keeps earlier revisions unchanged', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	try {
		const pal = host['namzu/pals/create']({
			name: 'Chosen',
			appearance: { character: 'spark', color: 'blue' },
		})
		expect(pal.appearance).toEqual({ character: 'spark', color: 'blue' })
		const updated = await host['namzu/pals/update']({
			id: pal.id,
			expectedRevision: 1,
			appearance: { character: 'sprout', color: 'amber' },
		})
		expect(updated.appearance).toEqual({ character: 'sprout', color: 'amber' })
		expect(host['namzu/pals/get']({ id: pal.id })?.appearance).toEqual(updated.appearance)
		expect(getPalRevision(pal.id, 1).appearance).toEqual(pal.appearance)
		await expect(
			host['namzu/pals/update']({
				id: pal.id,
				expectedRevision: 2,
				appearance: { character: 'spark', color: 'invalid' },
			}),
		).rejects.toThrow('appearance')
		expect(host['namzu/pals/get']({ id: pal.id })?.revision).toBe(2)
		expect(() =>
			host['namzu/pals/create']({
				name: 'Bad',
				appearance: { character: 'spark', color: 'blue', script: 'bad' },
			}),
		).toThrow('appearance')
		expect(listPals()).toHaveLength(1)
	} finally {
		await owner.close()
	}
})

it('logically deletes an offline Pal through the metadata host without initializing its computer', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const pal = createPal({ name: 'Deleted fixture' })
	const proof = join(pal.workspace, 'retained.txt')
	writeFileSync(proof, 'Retained output')
	const initialize = vi.spyOn(palEnvironment, 'getCliPalRuntime')
	try {
		expect(await host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).toEqual({
			id: pal.id,
			deleted: true,
		})
		expect(host['namzu/pals/get']({ id: pal.id })).toBeNull()
		expect(host['namzu/pals/list']()).toEqual([])
		expect(getPalRevision(pal.id, 1)).toEqual(pal)
		expect(await host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).toEqual({
			id: pal.id,
			deleted: true,
		})
		await expect(
			host['namzu/pals/update']({
				id: pal.id,
				expectedRevision: 1,
				paused: false,
			}),
		).rejects.toThrow('does not exist')
		expect(initialize).not.toHaveBeenCalled()
		expect(readFileSync(proof, 'utf8')).toBe('Retained output')
	} finally {
		await owner.close()
	}
})

it('validates exact deletion identity and revision before reading any computer state', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const pal = createPal({ name: 'Validation fixture' })
	const observed = vi.spyOn(palEnvironment, 'existingCliPalRuntime')
	try {
		for (const request of [
			{ id: '../escape', expectedRevision: 1 },
			{ id: pal.id, expectedRevision: 0 },
			{ id: pal.id, expectedRevision: 1.5 },
			{ id: pal.id, expectedRevision: Number.MAX_SAFE_INTEGER },
			{ id: pal.id, expectedRevision: '1' },
			{ id: pal.id },
			{ id: pal.id, expectedRevision: 1, purge: true },
		])
			await expect(host['namzu/pals/delete'](request)).rejects.toThrow('Invalid')
		expect(observed).not.toHaveBeenCalled()
		expect(getPal(pal.id)).toEqual(pal)
	} finally {
		await owner.close()
	}
})

it('refuses deletion of another Pal from an owned Pal workspace', async () => {
	const owner = runtime()
	const pal = createPal({ name: 'Owning fixture' })
	const other = createPal({ name: 'Other fixture' })
	try {
		await expect(
			createDesktopHostExtensions(owner, pal.workspace)['namzu/pals/delete']({
				id: other.id,
				expectedRevision: other.revision,
			}),
		).rejects.toThrow('does not own')
		expect(getPal(pal.id)).toEqual(pal)
		expect(getPal(other.id)).toEqual(other)
	} finally {
		await owner.close()
	}
})

it('retains the admitted home when observing the existing runtime yields to a home change', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const pal = createPal({ name: 'Original home' })
	const originalHome = process.env.NAMZU_HOME!
	const replacementHome = join(root, 'replacement-delete-state')
	mkdirSync(replacementHome)
	vi.stubEnv('NAMZU_HOME', replacementHome)
	const unrelated = createPal({ name: 'Replacement home' })
	vi.stubEnv('NAMZU_HOME', originalHome)
	vi.spyOn(palEnvironment, 'existingCliPalRuntime').mockImplementation(async () => {
		vi.stubEnv('NAMZU_HOME', replacementHome)
		return null
	})
	try {
		expect(await host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).toEqual({
			id: pal.id,
			deleted: true,
		})
		expect(getPal(pal.id, originalHome)).toBeNull()
		expect(getPal(unrelated.id, replacementHome)).toEqual(unrelated)
		expect(getPalRevision(pal.id, 1, originalHome)).toEqual(pal)
	} finally {
		vi.stubEnv('NAMZU_HOME', originalHome)
		await owner.close()
	}
})

it('requires existing model authority and warm guest cleanup to finish before deleting a profile', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const pal = createPal({ name: 'Lifecycle fixture' })
	const release = vi.fn(async () => {})
	const lease = {
		palId: pal.id,
		environmentId: 'fixture-environment',
		generation: 1,
		sandbox: { status: 'ready' } as sdk.Sandbox,
		computerUseHost: {
			capabilities: { screenshot: true, mouse: true, keyboard: true },
		} as sdk.ComputerUseHost,
		release,
	}
	const active = new PalRuntime({
		store: getCliPalStore(),
		environments: { acquire: async () => lease },
	})
	vi.spyOn(palEnvironment, 'existingCliPalRuntime').mockResolvedValue(active)
	try {
		const admission = await active.admitConversation({
			palId: pal.id,
			conversationId: 'text',
		})
		await expect(host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).rejects.toThrow(
			'Stop this Pal',
		)
		await admission.release()
		await active.startComputer(pal.id)
		expect(active.busy(pal.id)).toBe(false)
		await expect(host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).rejects.toThrow(
			'Stop this Pal',
		)
		expect(getPal(pal.id)).toEqual(pal)
		expect(release).not.toHaveBeenCalled()
		await active.stopComputer(pal.id)
		expect(release).toHaveBeenCalledTimes(1)
		expect(await host['namzu/pals/delete']({ id: pal.id, expectedRevision: 1 })).toEqual({
			id: pal.id,
			deleted: true,
		})
	} finally {
		await active.close()
		await owner.close()
	}
})

it('names an identity change instead of calling a saved conversation foreign, and leaves its journal alone', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const file = state.paths.sessionLog({ sessionId })
	const before = readFileSync(file, 'utf8')
	closeSessions(state)
	rmSync(join(root, 'state', 'identity.json'))
	try {
		const error = await host['namzu/conversations/archive']({
			sessionId,
		}).catch((e) => e)
		expect(error).toBeInstanceOf(Error)
		expect((error as Error).message).toBe(
			'This conversation was saved by a different Namzu identity.',
		)
		expect(readFileSync(file, 'utf8')).toBe(before)
	} finally {
		await owner.close()
	}
})

it('switches off the task that goes on in a conversation the person archives', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const made = sandbox()
	const paths = schedulePaths(namzuHomePath())
	const job = createJob(
		paths,
		confirmedJob(made, {
			delivery: {
				kind: 'source-conversation',
				sessionId,
				projectSlug: state.slug,
				projectId: state.projectId,
				tenantId: state.tenantId,
				continues: true,
			},
		}),
	)
	closeSessions(state)
	try {
		await host['namzu/conversations/archive']({ sessionId })
		expect(readJob(paths, job.id)).toMatchObject({
			state: 'paused',
			pausedBy: 'conversation-archived',
		})
	} finally {
		made.cleanup()
		await owner.close()
	}
})

it('reports a journal-less id as missing and still refuses one published for another workspace', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd, () => join(root, 'elsewhere'))
	host['namzu/project/trust']({ confirmed: true, cwd })
	const sessionId = generateSessionId()
	mkdirSync(join(root, 'elsewhere'), { recursive: true })
	try {
		await expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow(
			'does not belong to this project',
		)
	} finally {
		await owner.close()
	}
})

it('archives owned settled history idempotently while preserving strict messages and immutable log bytes', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const file = state.paths.sessionLog({ sessionId })
	const before = readFileSync(file, 'utf8')
	const original = await loadConversation(state, sessionId)
	try {
		const response = { sessionId, archived: true }
		expect(await host['namzu/conversations/archive']({ sessionId })).toEqual(response)
		expect(await host['namzu/conversations/archive']({ sessionId })).toEqual(response)
		expect(await host['namzu/conversations/list']()).toEqual([])
		expect(
			withoutJournalMetadata((await host['namzu/conversations/history']({ sessionId })).messages),
		).toEqual([
			{ role: 'user', text: 'Stored request' },
			{ role: 'assistant', text: 'Stored answer' },
		])
		expect(await loadConversation(state, sessionId)).toEqual(original)
		expect(readFileSync(file, 'utf8').startsWith(before)).toBe(true)
		const facts = await sessionStorage.readConversationRecords(state, sessionId)
		expect(facts?.archived).toBe(true)
		expect(
			facts?.records.filter((record) => record.type === 'session_updated' && record.archived),
		).toHaveLength(1)
		await expect(owner.gateway.load?.(sessionId, cwd)).rejects.toThrow('archived')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('searches beyond recents by evidence and title, and pages only owned matching rows', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	try {
		const oldest = await startConversation(state)
		await recordTurn(
			state,
			oldest,
			[createUserMessage('Remembered prompt'), createAssistantMessage('Oldest cobalt answer')],
			{
				records: [
					{
						type: 'message_completed',
						iteration: 1,
						messageId: generateMessageId(),
						content: 'Oldest cobalt answer',
						stopReason: 'end_turn',
					},
				],
			},
		)
		await sessionStorage.setTitle(state, oldest, 'Remembered lighthouse')
		for (let i = 0; i < 149; i++) {
			const id = await startConversation(state)
			await recordTurn(state, id, [createUserMessage('A filler prompt')])
		}
		expect(await host['namzu/conversations/list']()).toHaveLength(100)
		expect(await host['namzu/conversations/search']({ query: 'cobalt' })).toMatchObject({
			hits: [{ sessionId: oldest, archived: false, excerpt: expect.stringContaining('cobalt') }],
		})
		expect(await host['namzu/conversations/search']({ query: 'lighthouse' })).toEqual({
			hits: [
				{
					sessionId: oldest,
					archived: false,
					excerpt: 'Remembered lighthouse',
					// Enough for a row of its own when the list does not hold the conversation. The words
					// are its title, so there is no place in its messages to go to.
					title: 'Remembered lighthouse',
					updatedAt: expect.any(String),
					findable: false,
				},
			],
		})
		const other = await startConversation({ ...state, projectId: generateProjectId() })
		await recordTurn(state, other, [], {
			records: [
				{
					type: 'message_completed',
					iteration: 1,
					messageId: generateMessageId(),
					content: 'Foreign cobalt answer',
					stopReason: 'end_turn',
				},
			],
		})
		await archiveConversation(state, oldest)
		expect(await host['namzu/conversations/search']({ query: 'cobalt' })).toEqual({ hits: [] })
		const archived = (await host['namzu/conversations/search']({ query: 'cobalt', archived: true }))
			.hits
		expect(archived.map(({ sessionId, archived }) => ({ sessionId, archived }))).toEqual([
			{ sessionId: oldest, archived: true },
		])
		expect(
			await host['namzu/conversations/search']({ query: 'cobalt', archived: 'both', offset: 1 }),
		).toEqual({ hits: [] })
		expect(await host['namzu/conversations/archived']({ limit: 1, offset: 0 })).toMatchObject([
			{ id: oldest },
		])
		expect(await host['namzu/conversations/archived']({ limit: 1, offset: 1 })).toEqual([])
		expect(
			(await host['namzu/conversations/history']({ sessionId: oldest, archived: true })).messages,
		).toContainEqual(expect.objectContaining({ text: 'Oldest cobalt answer' }))
		await expect(
			host['namzu/conversations/search']({ query: 'cobalt', offset: -1 }),
		).rejects.toThrow('offset')
	} finally {
		closeSessions(state)
		await owner.close()
	}
}, 30_000) // Writes and indexes 150 real journals.

it('permanently deletes an archived conversation and its private files', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const log = state.paths.sessionLog({ sessionId })
		const dir = state.paths.sessionDir({ sessionId })
		const attachment = join(dir, 'attachments', 'proof.txt')
		mkdirSync(dirname(attachment), { recursive: true })
		writeFileSync(attachment, 'private attachment')
		const childId = generateSessionId()
		const child = DiskSessionLog.at(state.paths, { sessionId: childId, ancestors: [sessionId] })
		const childLease = await child.claim({ holder: 'fixture child', ttlMs: 60_000 })
		if (!childLease) throw new Error('Could not open the fixture child journal.')
		await child.append(childLease, {
			type: 'session_started',
			projectId: state.projectId,
			tenantId: state.tenantId,
			cwd,
			agent: { id: 'fixture-child', name: 'Fixture child' },
			parent: {
				sessionId,
				turnId: generateTurnId(),
				toolCallId: 'fixture tool call',
				rootSessionId: sessionId,
				depth: 1,
				kind: 'agent_spawn',
			},
		})
		const childLog = state.paths.subagentLog({ sessionId }, childId)
		await state.index.sync(state.root)
		expect(await state.index.getSession(childId)).toBeDefined()
		const workspaceFile = join(cwd, 'proof.txt')
		writeFileSync(workspaceFile, 'workspace file')
		const remove = (id: string, confirmed = true) =>
			host['namzu/conversations/delete']({ sessionId: id, confirmed })
		const foreign = await startConversation({ ...state, tenantId: generateTenantId() })
		await expect(remove(foreign)).rejects.toThrow('does not belong')
		await archiveConversation(state, sessionId)
		await expect(remove(sessionId, false)).rejects.toThrow('Confirm')
		await expect(remove(sessionId)).rejects.toThrow('child conversation still has a writer')
		await child.release(childLease)
		const jobs = vi.spyOn(owner, 'jobs').mockReturnValue([{ status: 'running' }] as never)
		await expect(remove(sessionId)).rejects.toThrow('background work')
		jobs.mockRestore()
		const jobFile = join(schedulePaths(namzuHomePath()).jobs, 'fixture-job.json')
		mkdirSync(dirname(jobFile), { recursive: true })
		writeFileSync(jobFile, JSON.stringify({ delivery: { sessionId } }))
		await expect(remove(sessionId)).rejects.toThrow('scheduled task')
		expect(existsSync(log)).toBe(true)
		unlinkSync(jobFile)
		expect(
			await host['namzu/conversations/search']({ query: 'Stored answer', archived: true }),
		).toMatchObject({
			hits: [{ sessionId, archived: true }],
		})
		expect(await remove(sessionId)).toEqual({ sessionId, deleted: true })
		expect(readdirSync(dirname(log))).not.toContain(sessionId)
		expect(existsSync(log)).toBe(false)
		expect(existsSync(attachment)).toBe(false)
		expect(existsSync(childLog)).toBe(false)
		expect(await state.index.getSession(childId)).toBeUndefined()
		expect(existsSync(state.paths.sessionLog({ sessionId: foreign }))).toBe(true)
		expect(readFileSync(workspaceFile, 'utf8')).toBe('workspace file')
		expect(await state.index.searchEvidence({ sessionId, query: 'Stored answer' })).toEqual([])
		expect(
			await host['namzu/conversations/search']({ query: 'Stored answer', archived: 'both' }),
		).toEqual({ hits: [] })
		expect(await host['namzu/conversations/archived']()).toEqual([])
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('deletes an idle conversation that is not archived, and only its own files', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const other = await seeded('Another request')
		const remove = (id: string) =>
			host['namzu/conversations/delete']({ sessionId: id, confirmed: true })
		// A path-shaped id never names a file.
		await expect(remove('../../etc/passwd')).rejects.toThrow()
		await expect(remove(`${sessionId}/../${other.sessionId}`)).rejects.toThrow()
		const log = state.paths.sessionLog({ sessionId })
		const siblingLog = state.paths.sessionLog({ sessionId: other.sessionId })
		const dir = state.paths.sessionDir({ sessionId })
		mkdirSync(join(dir, 'subagents'), { recursive: true })
		writeFileSync(join(dir, 'subagents', 'note.txt'), 'own sub-agent file')
		expect(existsSync(log)).toBe(true)
		expect(await remove(sessionId)).toEqual({ sessionId, deleted: true })
		expect(existsSync(log)).toBe(false)
		expect(existsSync(dir)).toBe(false)
		expect(existsSync(siblingLog)).toBe(true)
		expect(await host['namzu/conversations/list']()).toHaveLength(1)
		closeSessions(other.state)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('leaves a fork alone when its source is deleted, and follows no link out of the conversation folder', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const outside = mkdtempSync(join(tmpdir(), 'namzu-delete-outside-'))
	try {
		const remove = (id: string) =>
			host['namzu/conversations/delete']({ sessionId: id, confirmed: true })
		const fork = await sessionStorage.forkConversation(state, sessionId)
		const kept = join(outside, 'keep.txt')
		writeFileSync(kept, 'outside the conversation')
		const dir = state.paths.sessionDir({ sessionId })
		mkdirSync(join(dir, 'tool-results'), { recursive: true })
		symlinkSync(outside, join(dir, 'tool-results', 'link'))
		expect(await remove(sessionId)).toEqual({ sessionId, deleted: true })
		expect(existsSync(dir)).toBe(false)
		// The link went with the folder; what it pointed at did not.
		expect(readFileSync(kept, 'utf8')).toBe('outside the conversation')
		expect(existsSync(state.paths.sessionLog({ sessionId: fork.id }))).toBe(true)
		expect(await remove(fork.id)).toEqual({ sessionId: fork.id, deleted: true })

		// A conversation folder that is itself a link is refused and nothing behind it is touched.
		const linked = await seeded('Linked request')
		const linkedDir = linked.state.paths.sessionDir({ sessionId: linked.sessionId })
		rmSync(linkedDir, { recursive: true, force: true })
		symlinkSync(outside, linkedDir)
		await expect(remove(linked.sessionId)).rejects.toThrow('regular journal')
		expect(readFileSync(kept, 'utf8')).toBe('outside the conversation')
		expect(existsSync(linked.state.paths.sessionLog({ sessionId: linked.sessionId }))).toBe(true)
		unlinkSync(linkedDir)
		closeSessions(linked.state)
	} finally {
		closeSessions(state)
		await owner.close()
		rmSync(outside, { recursive: true, force: true })
	}
})

it('refuses to delete an unarchived conversation that has background work, and keeps its journal', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const jobs = vi.spyOn(owner, 'jobs').mockReturnValue([{ status: 'running' }] as never)
		await expect(
			host['namzu/conversations/delete']({ sessionId, confirmed: true }),
		).rejects.toThrow('background work')
		jobs.mockRestore()
		await expect(host['namzu/conversations/delete']({ sessionId })).rejects.toThrow('Confirm')
		expect(existsSync(state.paths.sessionLog({ sessionId }))).toBe(true)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('refuses to delete a conversation that is being written, a sub-agent conversation or a Pal conversation', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const remove = (id: string) =>
			host['namzu/conversations/delete']({ sessionId: id, confirmed: true })
		const log = DiskSessionLog.at(state.paths, { sessionId })
		const lease = await log.claim({ holder: 'fixture turn', ttlMs: 60_000 })
		if (!lease) throw new Error('Could not open the fixture journal.')
		await log.beginTurn(lease, {
			turnId: generateTurnId(),
			userMessageId: generateMessageId(),
			config: { model: 'mock', tokenBudget: 1000, timeoutMs: 1000 },
		})
		await state.index.sync(state.root)
		// The lease says a reply is at work.
		await expect(remove(sessionId)).rejects.toThrow('still has a writer')
		expect(existsSync(state.paths.sessionLog({ sessionId }))).toBe(true)

		const childId = generateSessionId()
		const child = DiskSessionLog.at(state.paths, { sessionId: childId, ancestors: [sessionId] })
		const childLease = await child.claim({ holder: 'fixture child', ttlMs: 60_000 })
		if (!childLease) throw new Error('Could not open the fixture child journal.')
		await child.append(childLease, {
			type: 'session_started',
			projectId: state.projectId,
			tenantId: state.tenantId,
			cwd,
			agent: { id: 'fixture-child', name: 'Fixture child' },
			parent: {
				sessionId,
				turnId: generateTurnId(),
				toolCallId: 'fixture tool call',
				rootSessionId: sessionId,
				depth: 1,
				kind: 'agent_spawn',
			},
		})
		await child.release(childLease)
		await state.index.sync(state.root)
		await expect(remove(childId)).rejects.toThrow()
		expect(existsSync(state.paths.subagentLog({ sessionId }, childId))).toBe(true)

		// Cut off, with the turn still open in its log and nobody writing it, it can be deleted.
		await log.release(lease)
		await expect(remove(sessionId)).resolves.toEqual({ sessionId, deleted: true })
		expect(existsSync(state.paths.sessionLog({ sessionId }))).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}

	const pal = createPal({ name: 'Delete boundary fixture' })
	const palOwner = runtime()
	const palSession = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, palSession)
	const palHost = createDesktopHostExtensions(palOwner, pal.workspace)
	palHost['namzu/project/trust']({ confirmed: true, cwd: pal.workspace })
	try {
		await expect(
			palHost['namzu/conversations/delete']({ sessionId: palSession, confirmed: true }),
		).rejects.toThrow('Pal')
	} finally {
		await palOwner.close()
	}
})

it('lists archived conversations and restores one back into the ordinary list', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	await expect(host['namzu/conversations/archived']({})).rejects.toThrow('Trust this folder')
	await expect(
		host['namzu/conversations/unarchive']({ sessionId: generateSessionId() }),
	).rejects.toThrow('Trust this folder')
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		expect(await host['namzu/conversations/archived']({})).toEqual([])
		await expect(host['namzu/conversations/unarchive']({ sessionId })).rejects.toThrow(
			'not archived',
		)
		await host['namzu/conversations/archive']({ sessionId })
		const archived = await host['namzu/conversations/archived']({})
		expect(archived).toHaveLength(1)
		expect(archived[0]).toMatchObject({ id: sessionId })
		expect(await host['namzu/conversations/list']()).toEqual([])
		const restored = await host['namzu/conversations/unarchive']({ sessionId })
		expect(restored).toMatchObject({ id: sessionId })
		expect(await host['namzu/conversations/archived']({})).toEqual([])
		expect(await host['namzu/conversations/list']()).toHaveLength(1)
		await expect(host['namzu/conversations/unarchive']({ sessionId })).rejects.toThrow(
			'not archived',
		)
		await expect(
			host['namzu/conversations/unarchive']({ sessionId: generateSessionId() }),
		).rejects.toThrow('does not belong')
		await expect(host['namzu/conversations/unarchive']({ sessionId, purge: true })).rejects.toThrow(
			'Invalid',
		)
		await expect(host['namzu/conversations/archived']({ extra: 1 })).rejects.toThrow('Invalid')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('deletes for the archive only what is still archived when the engine holds it', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const remove = () => host['namzu/conversations/delete_archived']({ sessionId, confirmed: true })
	try {
		await host['namzu/conversations/archive']({ sessionId })
		// Restored from somewhere else after the question was asked.
		await host['namzu/conversations/unarchive']({ sessionId })
		await expect(remove()).resolves.toEqual({ sessionId, deleted: false, reason: 'notArchived' })
		expect(existsSync(state.paths.sessionLog({ sessionId }))).toBe(true)
		expect(await host['namzu/conversations/list']()).toHaveLength(1)
		await host['namzu/conversations/archive']({ sessionId })
		await expect(remove()).resolves.toEqual({ sessionId, deleted: true })
		expect(existsSync(state.paths.sessionLog({ sessionId }))).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('lists no archived conversations and refuses a restore in a Pal workspace', async () => {
	const pal = createPal({ name: 'Archive boundary fixture' })
	const owner = runtime()
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const host = createDesktopHostExtensions(owner, pal.workspace)
	host['namzu/project/trust']({ confirmed: true, cwd: pal.workspace })
	try {
		expect(await host['namzu/conversations/archived']({})).toEqual([])
		await expect(host['namzu/conversations/unarchive']({ sessionId })).rejects.toThrow('Pal')
	} finally {
		await owner.close()
	}
})

it('refuses to restore a conversation whose log has no session header', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = generateSessionId()
	try {
		await expect(host['namzu/conversations/unarchive']({ sessionId })).rejects.toThrow()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives settled native history by releasing only its owning SDK harness writer', async () => {
	const base = runtime()
	const close = vi.fn(async () => ({ stopped: true as const }))
	const adapter: HarnessAdapter = {
		engineId: 'codex',
		profileRef: 'archive-native-fixture',
		open: async ({ cwd, model, resume }, emit) => {
			const binding = resume ?? {
				v: 1,
				engineId: 'codex',
				profileRef: 'archive-native-fixture',
				nativeSessionId: 'opaque-archive-native-session',
				cwd,
				initialModel: model as string,
			}
			return {
				binding,
				capabilities: {
					persistentSessions: true,
					history: 'snapshot',
					models: 'discover',
					permissions: 'interactive',
					interrupt: 'native-terminal',
					attachments: [],
					reviewModes: ['prompt'],
				},
				models: async () => [{ id: 'native-fixture-model', label: 'Native fixture model' }],
				dispatch: async () => {
					const turn = {
						nativeSessionId: binding.nativeSessionId,
						nativeTurnId: 'archive-turn',
					}
					await emit({ kind: 'turn-started', ...turn })
					await emit({
						kind: 'message-started',
						...turn,
						nativeItemId: 'archive-answer',
					})
					await emit({
						kind: 'message-completed',
						...turn,
						nativeItemId: 'archive-answer',
						content: 'Preserved native answer',
						stopReason: 'end_turn',
					})
					await emit({
						kind: 'turn-completed',
						...turn,
						status: 'completed',
						finalItemId: 'archive-answer',
						result: 'Preserved native answer',
					})
					return turn
				},
				interrupt: async () => ({ requested: true }),
				respond: async () => ({ sent: true }),
				readHistory: async () => ({
					binding,
					events: [],
					pendingReviews: [],
					complete: true,
				}),
				close,
			}
		},
	}
	const owner = withCliHarnesses(base, cwd, {
		adapter: async () => adapter,
		models: async () => [{ id: 'native-fixture-model', label: 'Native fixture model' }],
		installed: async () => true,
	})
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const sessionId = generateSessionId()
	await owner.selectHarness(sessionId, 'codex-cli')
	await owner.gateway.prompt({
		sessionId,
		cwd,
		prompt: 'Native archived request',
		history: [],
		filesystem: undefined,
		signal: new AbortController().signal,
		onEvent: () => {},
		ask: async () => ({ kind: 'reject' }),
	})
	const state = await openSessions(cwd)
	const file = state.paths.sessionLog({ sessionId })
	const before = readFileSync(file, 'utf8')
	try {
		expect(
			await DiskSessionLog.at(state.paths, { sessionId }).claim({
				holder: 'competing-archive-fixture',
				ttlMs: 30_000,
			}),
		).toBeNull()
		expect(await host['namzu/conversations/archive']({ sessionId })).toEqual({
			sessionId,
			archived: true,
		})
		expect(close).toHaveBeenCalledOnce()
		expect(readFileSync(file, 'utf8').startsWith(before)).toBe(true)
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(true)
		expect(
			withoutJournalMetadata((await host['namzu/conversations/history']({ sessionId })).messages),
		).toEqual([
			{ role: 'user', text: 'Native archived request' },
			{ role: 'assistant', text: 'Preserved native answer' },
		])
		expect(await host['namzu/conversations/list']()).toEqual([])
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives a claimed Pal through its original strict path without invoking native engines', async () => {
	const pal = createPal({ name: 'Archive ownership fixture' })
	const adapter = vi.fn(async () => {
		throw new Error('Pal archive must not construct a native engine')
	})
	const models = vi.fn(async () => {
		throw new Error('Pal archive must not discover native models')
	})
	const owner = withCliHarnesses(runtime(), pal.workspace, {
		adapter,
		models,
		installed: async () => false,
	})
	const host = createDesktopHostExtensions(owner, pal.workspace)
	const sessionId = generateSessionId()
	await claimPalConversation(pal.workspace, pal.id, sessionId)
	const state = await openSessions(pal.workspace)
	await recordTurn(state, sessionId, [
		createUserMessage('Retain this Pal conversation'),
		createAssistantMessage('The conversation will stay in history.'),
	])
	const file = state.paths.sessionLog({ sessionId })
	const before = readFileSync(file, 'utf8')
	try {
		expect(await host['namzu/conversations/archive']({ sessionId })).toEqual({
			sessionId,
			archived: true,
		})
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(true)
		expect(readFileSync(file, 'utf8').startsWith(before)).toBe(true)
		expect(
			withoutJournalMetadata((await host['namzu/conversations/history']({ sessionId })).messages),
		).toEqual([
			{ role: 'user', text: 'Retain this Pal conversation' },
			{ role: 'assistant', text: 'The conversation will stay in history.' },
		])
		expect(adapter).not.toHaveBeenCalled()
		expect(models).not.toHaveBeenCalled()
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('reports absent unsent history truthfully without creating a journal or preparing a runtime', async () => {
	const owner = runtime()
	const id = generateSessionId()
	const host = createDesktopHostExtensions(owner, cwd, (sessionId) =>
		sessionId === id ? cwd : undefined,
	)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const load = vi.spyOn(owner.gateway, 'load')
	const prepare = vi.spyOn(owner, 'providerStatus')
	try {
		expect(await host['namzu/conversations/archive']({ sessionId: id })).toEqual({
			sessionId: id,
			archived: false,
			missing: true,
		})
		expect(existsSync(state.paths.sessionLog({ sessionId: id }))).toBe(false)
		expect(load).not.toHaveBeenCalled()
		expect(prepare).not.toHaveBeenCalled()
		expect(await host['namzu/conversations/list']()).toEqual([])
		await expect(
			host['namzu/conversations/archive']({ sessionId: 'unowned-path' }),
		).rejects.toThrow('conversation id')
		await expect(
			host['namzu/conversations/archive']({ sessionId: id, purge: true }),
		).rejects.toThrow('archive request')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it.each(['empty', ...(process.platform === 'win32' ? [] : ['dangling symlink'])])(
	'refuses an existing %s journal instead of claiming physical absence or repairing it',
	async (kind) => {
		const owner = runtime()
		const host = createDesktopHostExtensions(owner, cwd)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const state = await openSessions(cwd)
		const sessionId = generateSessionId()
		const file = state.paths.sessionLog({ sessionId })
		mkdirSync(dirname(file), { recursive: true })
		if (kind === 'empty') writeFileSync(file, '')
		else symlinkSync(join(root, 'deliberately-absent-journal'), file)
		const original = lstatSync(file)
		try {
			await expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow(
				'no verified session header',
			)
			const retained = lstatSync(file)
			expect(retained.ino).toBe(original.ino)
			expect(retained.size).toBe(original.size)
			expect(retained.isSymbolicLink()).toBe(kind !== 'empty')
			if (kind === 'empty') expect(readFileSync(file, 'utf8')).toBe('')
		} finally {
			closeSessions(state)
			await owner.close()
		}
	},
)

it.each(['projectId', 'tenantId'] as const)(
	'refuses archive when the real journal records another %s',
	async (field) => {
		const owner = runtime()
		const host = createDesktopHostExtensions(owner, cwd)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const state = await openSessions(cwd)
		const sessionId = await startConversation(
			field === 'projectId'
				? { ...state, projectId: generateProjectId() }
				: { ...state, tenantId: generateTenantId() },
		)
		const before = readFileSync(state.paths.sessionLog({ sessionId }), 'utf8')
		try {
			await expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow(
				field === 'projectId' ? 'does not belong' : 'different Namzu identity',
			)
			expect(readFileSync(state.paths.sessionLog({ sessionId }), 'utf8')).toBe(before)
		} finally {
			closeSessions(state)
			await owner.close()
		}
	},
)

it('refuses corrupt archive history and open parked turns without mutating either log', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const corruptId = await startConversation(state)
	const parkedId = await startConversation(state)
	await recordTurn(state, parkedId, [createUserMessage('Waiting for review')], {
		status: 'paused',
	})
	appendFileSync(state.paths.sessionLog({ sessionId: corruptId }), '{broken durable record}\n')
	try {
		for (const sessionId of [corruptId, parkedId]) {
			const before = readFileSync(state.paths.sessionLog({ sessionId }), 'utf8')
			await expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow()
			expect(readFileSync(state.paths.sessionLog({ sessionId }), 'utf8')).toBe(before)
		}
		expect((await sessionStorage.readConversationRecords(state, parkedId))?.archived).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('stops a conversation’s development servers when it is put away, and nothing while other work runs', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const second = await seeded()
	const missingId = generateSessionId()
	const running = new Set<string>()
	vi.spyOn(owner, 'jobs').mockImplementation(
		() =>
			['job-web', 'job-other'].map((id) => ({
				id,
				status: running.has(id) ? 'running' : 'killed',
			})) as unknown as readonly sdk.BackgroundJob[],
	)
	const servers = owner.devServers
	if (!servers) throw new Error('This runtime has no development servers.')
	vi.spyOn(servers, 'list').mockImplementation(async () => ({
		servers: running.has('job-web')
			? [
					{
						name: 'web',
						port: 4173,
						url: 'http://localhost:4173',
						state: 'running' as const,
						attempt: 1,
						live: true as const,
						jobId: 'job-web',
					},
				]
			: [],
		jobs: [],
	}))
	let stops = true
	const stopAll = vi.spyOn(servers, 'stopAll').mockImplementation(async () => {
		if (stops) running.delete('job-web')
	})
	const archive = (id: string) => host['namzu/conversations/archive']({ sessionId: id })
	const remove = (id: string) =>
		host['namzu/conversations/delete']({ sessionId: id, confirmed: true })
	try {
		// Something else runs too: refused as ever, with the server left running.
		running.add('job-web').add('job-other')
		await expect(archive(sessionId)).rejects.toThrow('background work')
		await expect(remove(sessionId)).rejects.toThrow('background work')
		expect(stopAll).not.toHaveBeenCalled()

		// A server that could not be stopped keeps the conversation.
		running.delete('job-other')
		stops = false
		await expect(archive(sessionId)).rejects.toThrow('background work')
		await expect(remove(sessionId)).rejects.toThrow('background work')
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(false)

		stops = true
		expect(await archive(sessionId)).toMatchObject({ archived: true })
		expect(running.size).toBe(0)
		running.add('job-web')
		expect(await archive(missingId)).toMatchObject({ missing: true })
		expect(running.size).toBe(0)
		running.add('job-web')
		expect(await remove(second.sessionId)).toMatchObject({ deleted: true })
		expect(running.size).toBe(0)
	} finally {
		closeSessions(second.state)
		closeSessions(state)
		await owner.close()
	}
})

it('requires idle known background jobs for both durable archive and missing receipts', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const missingId = generateSessionId()
	const jobs = vi.spyOn(owner, 'jobs')
	try {
		for (const unsafe of [
			[{ status: 'running' }],
			[{ status: 'exited', recoveryRequired: true }],
			undefined,
		]) {
			jobs.mockReturnValue(unsafe as unknown as readonly sdk.BackgroundJob[])
			await expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow(
				'background work',
			)
			await expect(host['namzu/conversations/archive']({ sessionId: missingId })).rejects.toThrow(
				'background work',
			)
		}
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(false)
		expect(existsSync(state.paths.sessionLog({ sessionId: missingId }))).toBe(false)
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('archives only the captured trusted home when indexed opening yields to an ambient home change', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const replacementHome = join(root, 'replacement-archive-state')
	mkdirSync(replacementHome)
	const actualOpen = sessionStorage.openSessions
	vi.spyOn(sessionStorage, 'openSessions').mockImplementation(async (...args) => {
		const opened = await actualOpen(...args)
		vi.stubEnv('NAMZU_HOME', replacementHome)
		return opened
	})
	try {
		expect(await host['namzu/conversations/archive']({ sessionId })).toEqual({
			sessionId,
			archived: true,
		})
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(true)
	} finally {
		vi.stubEnv('NAMZU_HOME', state.root)
		closeSessions(state)
		await owner.close()
	}
})

it('keeps idempotent archive retries behind an existing writer lease', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	await archiveConversation(state, sessionId)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	const held = await log.claim({ holder: 'fixture-writer', ttlMs: 30_000 })
	expect(held).not.toBeNull()
	let attempted!: () => void
	const blocked = new Promise<void>((resolve) => {
		attempted = resolve
	})
	const claim = DiskSessionLog.prototype.claim
	vi.spyOn(DiskSessionLog.prototype, 'claim').mockImplementation(async function (
		this: DiskSessionLog,
		request,
	) {
		const result = await claim.call(this, request)
		if (this.sessionId === sessionId && !result) attempted()
		return result
	})
	vi.useFakeTimers()
	try {
		const rejected = expect(host['namzu/conversations/archive']({ sessionId })).rejects.toThrow(
			'another writer holds',
		)
		await blocked
		await vi.advanceTimersByTimeAsync(5_000)
		await rejected
		expect((await sessionStorage.readConversationRecords(state, sessionId))?.archived).toBe(true)
	} finally {
		vi.useRealTimers()
		await log.release(held!)
		closeSessions(state)
		await owner.close()
	}
})

it('validates delegated work requests and checks project and child ownership', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const list = host['namzu/agents/list']
	const read = host['namzu/agents/read']
	const stop = host['namzu/agents/stop']
	const unknown = generateSessionId()
	await expect(list({ sessionId: unknown })).rejects.toThrow('Trust this folder')
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		expect(() => list({ sessionId, extra: true })).toThrow('Invalid delegated work request')
		expect(() => read({ sessionId, childSessionId: '../child' })).toThrow(
			'Invalid delegated work request',
		)
		expect(() => read({ sessionId, childSessionId: unknown, cursor: -1 })).toThrow(
			'Invalid delegated work request',
		)
		expect(() => stop({ sessionId, childSessionId: unknown, cursor: 0 })).toThrow(
			'Invalid delegated work request',
		)
		await expect(list({ sessionId: unknown })).rejects.toThrow('does not belong')
		await expect(read({ sessionId, childSessionId: unknown })).rejects.toThrow('No saved agent')
		await expect(stop({ sessionId, childSessionId: unknown })).resolves.toEqual({ stopped: false })
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('passes the person\u2019s message to an agent through the engine and says why it was refused', async () => {
	const messageAgent = vi.fn(async (_id: string, _child: string, _message: string) => ({
		kind: 'queued' as const,
	}))
	const owner = Object.assign(runtime(), {
		messageAgent,
		liveAgents: () => [
			{
				sessionId: undefined,
				status: 'working',
				toolUseId: 'call-1',
				description: 'Summarise the folder',
				model: 'mock-model',
				tokens: 1200,
				toolCalls: 2,
				latestTool: `mcp__${'long'.repeat(40)}`,
				startedAt: 1000,
				waiting: 'connection' as const,
			},
		],
	})
	const host = createDesktopHostExtensions(owner, cwd)
	const send = host['namzu/agents/send']!
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	const child = generateSessionId()
	try {
		expect(() => send({ sessionId, childSessionId: '../x', message: 'hi' })).toThrow(
			'Invalid delegated work request',
		)
		expect(() => send({ sessionId, childSessionId: child, message: 'hi', cursor: 0 })).toThrow(
			'Invalid delegated work request',
		)
		await expect(send({ sessionId, childSessionId: child, message: '   ' })).rejects.toThrow(
			'1 to 16000',
		)
		await expect(
			send({ sessionId, childSessionId: child, message: 'x'.repeat(16_001) }),
		).rejects.toThrow('1 to 16000')
		await expect(
			send({ sessionId, childSessionId: child, message: ' look at tests too ' }),
		).resolves.toEqual({ accepted: true, kind: 'queued' })
		expect(messageAgent).toHaveBeenCalledWith(sessionId, child, 'look at tests too')
		messageAgent.mockRejectedValueOnce(
			new Error('This agent is a saved record and cannot receive messages.'),
		)
		await expect(send({ sessionId, childSessionId: child, message: 'hi' })).rejects.toThrow(
			'saved record',
		)
		const listed = (await host['namzu/agents/list']!({ sessionId })) as {
			live: Record<string, unknown>[]
		}
		expect(listed.live[0]).toMatchObject({
			title: 'Summarise the folder',
			model: 'mock-model',
			tokens: 1200,
			toolCalls: 2,
			startedAt: 1000,
			latestTool: `mcp__${'long'.repeat(40)}`.slice(0, 120),
			waiting: 'connection',
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('lists a project thread with the fields the Threads tab reads and pauses it through the engine', async () => {
	const child = generateSessionId()
	const setThreadPaused = vi.fn(async (_id: string, _child: string, paused: boolean) => paused)
	const owner = Object.assign(runtime(), {
		setThreadPaused,
		liveAgents: () => [
			{
				sessionId: child,
				status: 'working',
				description: 'Fix the footer',
				threadFields: {
					thread: true as const,
					paused: false,
					waitingForLimit: true,
					resumesAt: 5000,
					worktree: 'its own worktree',
					paths: ['src/footer.ts'],
					costUsd: 0.25,
				},
			},
			{ sessionId: generateSessionId(), status: 'working', description: 'A plain helper' },
		],
	})
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const listed = (await host['namzu/agents/list']!({ sessionId })) as {
			live: Record<string, unknown>[]
		}
		expect(listed.live[0]).toMatchObject({
			thread: true,
			paused: false,
			waitingForLimit: true,
			resumesAt: 5000,
			worktree: 'its own worktree',
			paths: ['src/footer.ts'],
		})
		expect(listed.live[1]?.thread).toBeUndefined()
		await expect(
			host['namzu/agents/pause']!({ sessionId, childSessionId: child, paused: true }),
		).resolves.toEqual({ changed: true, paused: true })
		expect(setThreadPaused).toHaveBeenCalledWith(sessionId, child, true)
		expect(() =>
			host['namzu/agents/pause']!({ sessionId, childSessionId: child, paused: 'yes' }),
		).rejects.toThrow('pause or resume')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

/** A project chat that started one thread, with the thread's own journal, as a relaunched app finds them. */
async function leadWithThread(title: string) {
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const child = generateSessionId()
	const toolCallId = 'toolu_thread_one'
	const brief = threadBrief(
		{ id: 'p1', name: 'Garden' },
		title,
		'Write a two-line poem about rain.',
	)
	await recordTurn(
		state,
		sessionId,
		[createUserMessage('Start a thread.'), createAssistantMessage('Started it.')],
		{
			records: [
				{
					type: 'child_session_spawned',
					childSessionId: child,
					toolCallId,
					kind: 'agent_spawn',
					description: brief.split('\n')[0],
					path: `subagents/${child}.jsonl`,
				},
			],
		},
	)
	const writer = await LogWriter.open(state.paths, { sessionId: child, ancestors: [sessionId] })
	await writer.append({
		type: 'session_started',
		projectId: state.projectId,
		cwd,
		agent: { id: 'namzu', name: 'namzu' },
		parent: {
			sessionId,
			turnId: generateTurnId(),
			toolCallId,
			rootSessionId: sessionId,
			depth: 1,
			kind: 'agent_spawn',
		},
	} as SessionRecordDraft)
	const turnId = generateTurnId()
	await writer.beginTurn(turnId, brief)
	const callId = fixtureUuid('thread-bash-call')
	await writer.append({
		type: 'tool_executing',
		turnId,
		toolUseId: callId,
		toolName: 'bash',
		input: {},
	} as SessionRecordDraft)
	await writer.append({
		type: 'tool_completed',
		turnId,
		toolUseId: callId,
		toolName: 'bash',
		result: 'ok',
		isError: false,
		durationMs: 5,
	} as SessionRecordDraft)
	await writer.append({
		type: 'message',
		turnId,
		messageId: generateMessageId(),
		role: 'assistant',
		content: { role: 'assistant', content: 'Rain taps the glass.' },
	} as SessionRecordDraft)
	await writer.completeTurn(turnId, 'Rain taps the glass.', 7)
	await refreshIndexOf(state, sessionId)
	return { state, sessionId, child }
}
const refreshIndexOf = (
	state: Awaited<ReturnType<typeof openSessions>>,
	sessionId: ReturnType<typeof generateSessionId>,
) => sessionStorage.refreshIndex(state, sessionId)

const savedRecord = (extra: Record<string, unknown> = {}) => ({
	title: 'Rain poem',
	prompt: 'Write a two-line poem about rain.',
	result: 'Rain taps the glass.',
	status: 'completed',
	startedAt: 0,
	updatedAt: 4_102_444_800_000,
	tokens: 7,
	...extra,
})

it('reads a thread opened after a relaunch from the conversation its record names', async () => {
	const { state, sessionId, child } = await leadWithThread('Rain poem')
	const owner = Object.assign(runtime(), { savedThread: () => savedRecord({ sessionId: child }) })
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	try {
		const page = await host['namzu/agents/read']!({
			sessionId,
			childSessionId: 'thread:rain-poem',
		})
		expect(page).toMatchObject({
			replayed: true,
			running: false,
			status: 'completed',
			title: 'Rain poem',
			task: expect.stringContaining('Write a two-line poem about rain.'),
			threadTask: 'Write a two-line poem about rain.',
			stats: { toolCalls: 1, tokens: 7, durationMs: 10 },
		})
		expect((page as { work: { tools: unknown[] } }).work.tools).toMatchObject([{ name: 'bash' }])
		expect((page as { messages: unknown[] }).messages.at(-1)).toMatchObject({
			role: 'assistant',
			text: 'Rain taps the glass.',
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('finds the conversation of an older thread record by its title, and only when it is the one match', async () => {
	const { state, sessionId } = await leadWithThread('Rain poem')
	const owner = Object.assign(runtime(), { savedThread: () => savedRecord() })
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	try {
		const page = await host['namzu/agents/read']!({
			sessionId,
			childSessionId: 'thread:rain-poem',
		})
		expect(page).toMatchObject({
			stats: { toolCalls: 1 },
			threadTask: 'Write a two-line poem about rain.',
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
	// A thread whose title no saved agent carries reads from what its record saved.
	const other = await leadWithThread('Rain poem')
	const unmatched = Object.assign(runtime(), {
		savedThread: () => savedRecord({ title: 'Garden note' }),
	})
	const hostOther = createDesktopHostExtensions(unmatched, cwd)
	try {
		const page = await hostOther['namzu/agents/read']!({
			sessionId: other.sessionId,
			childSessionId: 'thread:garden-note',
		})
		expect(page).toMatchObject({ replayed: true, stats: { toolCalls: 0 } })
		expect((page as { messages: unknown[] }).messages[0]).toMatchObject({
			messageId: 'thread-brief',
		})
	} finally {
		closeSessions(other.state)
		await unmatched.close()
	}
})

it('lists a thread that has no conversation here as an unopened row', async () => {
	const owner = Object.assign(runtime(), {
		liveAgents: () => [
			{
				sessionId: 'thread:fix-footer',
				status: 'running',
				description: 'Fix the footer',
				latestActivity: 'Interrupted. Resume carries on',
				unopened: true,
				threadFields: { thread: true as const, paused: true, paths: [], costUsd: 0 },
			},
		],
	})
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state, sessionId } = await seeded()
	try {
		const listed = (await host['namzu/agents/list']!({ sessionId })) as {
			live: Record<string, unknown>[]
		}
		expect(listed.live[0]).toMatchObject({
			sessionId: 'thread:fix-footer',
			unopened: true,
			thread: true,
			paused: true,
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('pages a cold shell result by owned turn and UTF-8 byte offset', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const read = host['namzu/tools/output']!
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const partial = '[stdout was truncated by the sandbox output cap.]'
	const output = '😀 İstanbul 東京\n'.repeat(6000)
	try {
		await recordTurn(
			state,
			sessionId,
			Array.from({ length: 70 }, (_, index) => createUserMessage(`Earlier record ${index}`)),
		)
		const bash = getBuiltinTools().find((tool) => tool.name === 'bash')!
		await drainQuery({
			provider: new MockLLMProvider({
				turns: [
					{
						toolCalls: [
							{ name: 'bash', args: { command: 'printf full' } },
							{ name: 'bash', args: { command: 'printf partial' } },
						],
					},
					{ text: 'Done.' },
				],
			}),
			messages: [createUserMessage('Print the fixture')],
			toolsets: [
				toolset('fixture', [
					{
						...bash,
						execute: async (input) => ({
							success: true,
							output: (input as { command: string }).command === 'printf full' ? output : partial,
						}),
					},
				]),
			],
			agentId: 'fixture',
			agentName: 'Fixture',
			sessionLog: DiskSessionLog.at(state.paths, { sessionId }),
			sessionId,
			tenantId: state.tenantId,
			projectId: state.projectId,
			topicId: state.topicId,
			workingDirectory: cwd,
			turnConfig: { model: 'mock', maxIterations: 3, tokenBudget: 100_000, timeoutMs: 30_000 },
		})
		const journal = await sessionStorage.readConversationRecords(state, sessionId)
		const result = journal?.records.find(
			(record) =>
				record.type === 'tool_completed' &&
				record.toolName === 'bash' &&
				Boolean(record.outputSpillPath),
		)
		if (result?.type !== 'tool_completed' || !result.outputSpillPath)
			throw new Error('Expected retained shell output')
		const params = { sessionId, turnId: result.turnId, toolCallId: result.toolUseId }
		await expect(read(params)).rejects.toThrow(/trust/i)
		host['namzu/project/trust']({ confirmed: true, cwd })
		await expect(read({ ...params, sessionId: generateSessionId() })).rejects.toThrow(
			/does not belong/,
		)
		await expect(read({ ...params, byteOffset: -1 })).rejects.toThrow(/Invalid byte offset/)
		await expect(read({ ...params, byteOffset: 1 })).rejects.toThrow(/UTF-8 character/)
		let recovered = ''
		let offset: number | null = 0
		while (offset !== null) {
			const page = (await read({ ...params, byteOffset: offset })) as {
				text: string
				totalBytes: number
				nextByteOffset: number | null
				completeness: string
			}
			expect(page.completeness).toBe('full')
			expect(page.totalBytes).toBe(Buffer.byteLength(output))
			expect(Buffer.byteLength(page.text)).toBeLessThanOrEqual(65536)
			if (page.nextByteOffset !== null) expect(page.nextByteOffset).toBeGreaterThan(offset)
			recovered += page.text
			offset = page.nextByteOffset
		}
		expect(recovered).toBe(output)
		const clipped = journal?.records.find(
			(record) => record.type === 'tool_completed' && record.result === partial,
		)
		if (clipped?.type !== 'tool_completed') throw new Error('Expected partial shell output')
		await expect(
			read({ sessionId, turnId: clipped.turnId, toolCallId: clipped.toolUseId }),
		).resolves.toMatchObject({
			text: partial,
			completeness: 'partial',
			nextByteOffset: null,
		})
		rmSync(result.outputSpillPath)
		await expect(read(params)).resolves.toMatchObject({
			completeness: 'expired',
			nextByteOffset: null,
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('reads a committed tool image from its own project session only', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	const read = host['namzu/tools/image']
	if (!read) throw new Error('Expected image handler')
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const png =
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
	const tool = getBuiltinTools().find((tool) => tool.name === 'grep')
	if (!tool) throw new Error('Expected fixture tool')
	try {
		await drainQuery({
			provider: new MockLLMProvider({
				turns: [{ toolCalls: [{ name: 'grep', args: { pattern: 'fixture' } }] }, { text: 'Done.' }],
			}),
			messages: [createUserMessage('Show the picture')],
			toolsets: [
				toolset('fixture', [
					{
						...tool,
						execute: async () => ({
							success: true,
							output: 'Picture',
							content: [
								{ type: 'image', mediaType: 'image/png', data: png },
								{ type: 'image', mediaType: 'image/svg+xml', data: 'AA==' },
							],
						}),
					},
				]),
			],
			agentId: 'fixture',
			agentName: 'Fixture',
			sessionLog: DiskSessionLog.at(state.paths, { sessionId }),
			sessionId,
			tenantId: state.tenantId,
			projectId: state.projectId,
			topicId: state.topicId,
			workingDirectory: cwd,
			turnConfig: {
				model: 'mock',
				maxIterations: 3,
				tokenBudget: 100_000,
				timeoutMs: 30_000,
			},
		})
		const journal = await sessionStorage.readConversationRecords(state, sessionId)
		const completion = journal?.records.find((record) => record.type === 'tool_completed')
		if (completion?.type !== 'tool_completed') throw new Error('Expected tool completion')
		expect(completion.attachments).toEqual([
			{
				index: 0,
				mediaType: 'image/png',
				size: Buffer.from(png, 'base64').length,
			},
		])
		const params = { sessionId, toolCallId: completion.toolUseId, index: 0 }
		await expect(read(params)).rejects.toThrow(/trust/i)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const foreignRoot = join(root, 'foreign-image-project')
		mkdirSync(foreignRoot)
		const foreign = await openSessions(foreignRoot)
		try {
			const foreignSession = await startConversation(foreign)
			await expect(read({ ...params, sessionId: foreignSession })).rejects.toThrow(
				/does not belong|different project/,
			)
		} finally {
			closeSessions(foreign)
		}
		await expect(read({ ...params, index: -1 })).rejects.toThrow(/Invalid tool image/)
		await expect(read({ ...params, index: 1 })).rejects.toThrow(/unavailable/)
		await expect(read({ ...params, index: 4 })).rejects.toThrow(/unavailable/)
		await expect(read(params)).resolves.toEqual({
			mediaType: 'image/png',
			data: png,
		})
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('lists the pictures a saved message holds and reads one back from its own conversation only', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const png =
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
	const { state, sessionId } = await seeded(
		'Look at this\n\nAttached image: "dot.png"',
		undefined,
		[{ type: 'image', data: png, mediaType: 'image/png' }],
	)
	const plain = await seeded('No pictures here')
	try {
		const { messages } = await host['namzu/conversations/history']({ sessionId })
		const user = messages.find((row: { role: string }) => row.role === 'user')
		expect(user).toMatchObject({
			attachmentRefs: [
				{ index: 0, mediaType: 'image/png', bytes: Buffer.from(png, 'base64').length },
			],
		})
		// A message without pictures carries no new field at all.
		const quiet = (await host['namzu/conversations/history']({ sessionId: plain.sessionId }))
			.messages
		expect(quiet.every((row: object) => !('attachmentRefs' in row))).toBe(true)
		const read = host['namzu/conversations/attachment']
		if (!read) throw new Error('Expected attachment handler')
		const params = { sessionId, messageId: user?.messageId, index: 0 }
		await expect(read(params)).resolves.toEqual({
			mediaType: 'image/png',
			data: png,
			bytes: Buffer.from(png, 'base64').length,
		})
		await expect(read({ ...params, index: 1 })).rejects.toThrow('unavailable')
		await expect(read({ ...params, messageId: 'no-such-message' })).rejects.toThrow('unavailable')
		// Another conversation's message id is not readable through this one.
		await expect(read({ ...params, sessionId: plain.sessionId })).rejects.toThrow('unavailable')
		await expect(read({ ...params, extra: true })).rejects.toThrow('Invalid')
		await expect(read({ ...params, index: -1 })).rejects.toThrow('Invalid')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it('answers a suggested next message from the last exchange, and nothing when the setting is off', async () => {
	const owner = runtime()
	const sessionId = generateSessionId()
	const host = createDesktopHostExtensions(owner, cwd, (id) => (id === sessionId ? cwd : undefined))
	host['namzu/project/trust']({ confirmed: true, cwd })
	const suggest = vi.spyOn(owner, 'suggestPrompt').mockResolvedValue('Run the tests too')
	const turns = [
		{ role: 'user', text: 'Fix the build' },
		{ role: 'assistant', text: 'Fixed it.' },
	]
	try {
		const ask = host['namzu/prompt-suggestion/ask']
		if (!ask) throw new Error('Missing prompt suggestion method')
		await expect(ask({ sessionId: generateSessionId(), turns })).rejects.toThrow('does not belong')
		await expect(ask({ sessionId, turns: [...turns, ...turns] })).rejects.toThrow('Invalid')
		await expect(ask({ sessionId, turns, other: 1 })).rejects.toThrow('Invalid')
		// On by default.
		await expect(ask({ sessionId, turns })).resolves.toBe('Run the tests too')
		expect(suggest).toHaveBeenCalledExactlyOnceWith(sessionId, turns, expect.any(AbortSignal))
		// Turned off by the person: no request is made.
		mkdirSync(join(cwd, '.namzu'), { recursive: true })
		writeFileSync(join(cwd, '.namzu', 'settings.local.json'), '{"promptSuggestions": false}')
		suggest.mockClear()
		await expect(ask({ sessionId, turns })).resolves.toBeNull()
		expect(suggest).not.toHaveBeenCalled()
	} finally {
		await owner.close()
	}
})

it('reads no conversation of a folder whose trust is taken back while they are opened', async () => {
	const owner = runtime()
	const host = createDesktopHostExtensions(owner, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const { state } = await seeded()
	const actualOpen = sessionStorage.openSessions
	vi.spyOn(sessionStorage, 'openSessions').mockImplementation(async (...args) => {
		const opened = await actualOpen(...args)
		writeFileSync(join(opened.root, 'trust.json'), JSON.stringify({ version: 1, trusted: [] }))
		return opened
	})
	try {
		await expect(host['namzu/conversations/list']()).rejects.toThrow('Trust this folder')
	} finally {
		closeSessions(state)
		await owner.close()
	}
})

it.each([
	['removes it when nothing works in it', false],
	['keeps it while something works in it', true],
])(
	'judges an archived conversation’s worktree in the home the request began in: %s',
	async (_what, held) => {
		rmSync(join(cwd, '.git'), { recursive: true })
		const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
		git('init', '-q')
		git(
			...['-c', 'user.name=T', '-c', 'user.email=t@example.invalid'],
			...['commit', '-q', '--allow-empty', '-m', 'one'],
		)
		const owner = runtime()
		const host = createDesktopHostExtensions(owner, cwd)
		host['namzu/project/trust']({ confirmed: true, cwd })
		const { state, sessionId } = await seeded()
		const checkout = await createConversationCheckout({
			project: cwd,
			stateRoot: state.root,
			config: {},
			say: () => {},
			sessionDir: state.paths.sessionDir({ sessionId }),
		})
		const release = held
			? await holdConversationCheckout(cwd, checkout, 'another', checkout.path, state.root)
			: undefined
		const replacementHome = join(root, 'replacement-state')
		mkdirSync(replacementHome)
		const actualOpen = sessionStorage.openSessions
		vi.spyOn(sessionStorage, 'openSessions').mockImplementation(async (...args) => {
			const opened = await actualOpen(...args)
			vi.stubEnv('NAMZU_HOME', replacementHome)
			return opened
		})
		try {
			await host['namzu/conversations/archive']({ sessionId })
			expect(existsSync(checkout.path)).toBe(held)
		} finally {
			vi.stubEnv('NAMZU_HOME', state.root)
			await release?.()
			closeSessions(state)
			await owner.close()
		}
	},
)
