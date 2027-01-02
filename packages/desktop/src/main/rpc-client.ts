/** One owned CLI process per project. The renderer never sees this transport. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { AcpInitializeResult } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { ENGINE_NOT_CONNECTED, ENGINE_SILENT, ENGINE_SLOW } from '../shared/plain-error.js'
import {
	type DesktopDiagnosticContext,
	type DesktopDiagnosticEvent,
	type DesktopDiagnosticSink,
	desktopPermissionCheck,
	desktopStderrDetails,
} from './diagnostics.js'
import { ExpectedRuntimeCloseError } from './expected-close.js'
import { OPTIONAL_EXTENSION_GROUPS, type OptionalExtensionGroup } from './extension-groups.js'
import { FIRST_READ_NOTIFICATION, FIRST_READ_VARIABLE, type FirstRead } from './first-read.js'
import type { HostLauncher, HostRun } from './host-launcher.js'
import { scrub } from './kernel/log.js'
import { mainActivity } from './main-activity.js'
import { REQUIRED_EXTENSIONS, desktopInitializeParams } from './required-extensions.js'

const MAX_FRAME = 8 * 1024 * 1024
/** How long a request may wait before the window shows that Namzu is still working on it. */
export const SLOW_AFTER_MS = 30_000
/** After the slow state, how much longer before the request is given up. */
const NOT_ANSWERING_AFTER_MS = 90_000

/** Set while the engine is being woken, so the wake's own requests do not wait for the wake. */
const waking = new AsyncLocalStorage<true>()
/** The requests whose result is how a reply ended. */
const TURN_METHODS: ReadonlySet<string> = new Set(['session/prompt', 'namzu/sessions/retry'])
/**
 * The engine's classification of a failed reply, as diagnostic context. An engine that sends
 * none gives `undefined`; the diagnostics sink drops a value that is not a code word or a number.
 */
function stopContext(
	detail: unknown,
): { stopCode: string; stopStatus?: number; stopRetries?: number } | undefined {
	if (!detail || typeof detail !== 'object') return undefined
	const { code, status, retries } = detail as Record<string, unknown>
	if (typeof code !== 'string') return undefined
	return {
		stopCode: code,
		...(typeof status === 'number' ? { stopStatus: status } : {}),
		...(typeof retries === 'number' ? { stopRetries: retries } : {}),
	}
}
/**
 * Reads that only look: they do not count as use. They still start a sleeping engine, like any
 * request, so a caller that repeats one asks `isSleeping` first.
 */
const PASSIVE_METHODS: ReadonlySet<string> = new Set([
	'namzu/jobs/list',
	'namzu/workflows/list',
	'namzu/project/threads/list',
	// Read every few seconds by what draws threads; `keepAwake` says when it found work going on.
	'namzu/agents/list',
	// The branch and pull request under the box, asked again while a window is merely open.
	'namzu/project/pr',
	// Linked pull requests, looked up again while a window is merely open.
	'namzu/pull-requests/status',
	// The Browser pane's servers and the log under its page, read every second or two while it is up.
	'namzu/dev-servers/list',
	'namzu/dev-servers/log',
])

/** The engine answered other things but not this one in time. Nothing was lost; asking again is safe. */
export class EngineSlowError extends Error {
	constructor() {
		super(ENGINE_SLOW)
		this.name = 'EngineSlowError'
	}
}

/** The engine said nothing at all for the whole wait: it is stuck, and the app restarts it by itself. */
export class EngineNotAnsweringError extends Error {
	constructor() {
		super(ENGINE_SILENT)
		this.name = 'EngineNotAnsweringError'
	}
}

export interface RuntimeCommand {
	program: string
	args: string[]
	env?: NodeJS.ProcessEnv
	/** Variables added to the host's environment whichever engine the launcher chooses. */
	extraEnv?: Readonly<Record<string, string>>
	/** Applied last to the environment of each host start, whichever engine the launcher chose (the app's own tools on PATH). */
	transformEnv?: (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv>
	/** Waited for before each host start: what `transformEnv` reads is known then. */
	ready?: Promise<void>
	/** The app's own version, told to the host at initialize. Read from the app, never written here. */
	clientVersion?: string
	/** Capabilities added to the app's own at each `initialize`, read when the host starts. */
	capabilities?: () => readonly string[]
	/**
	 * Chooses the engine at every start. When present, `program`, `args` and `env` above are only
	 * the defaults the launcher's spawn specification is laid over.
	 */
	launcher?: HostLauncher
}
/** How many engine processes the app has started: each gets a number no other had. */
let enginesStarted = 0
export class RuntimeClient extends EventEmitter {
	private readonly connection = randomUUID()
	/** The number of the engine process this connection last started; a wake starts another. */
	engineNumber: number | undefined
	private pals = false
	supportsPals(): boolean {
		return this.pals
	}
	private palCommunication = false
	supportsPalCommunication(): boolean {
		return this.palCommunication
	}
	private palInboxStart = false
	supportsPalInboxStart(): boolean {
		return this.palInboxStart
	}
	private agentBrowserPane = false
	/**
	 * The engine takes the Browser pane's events (`namzu/browser/pane/event` and `/state`), so its
	 * browser tools can work in a tab of the pane. Whether it does is up to the engine at each
	 * session: it asks for the pane only when this app named the capability at `initialize`.
	 */
	supportsAgentBrowserPane(): boolean {
		return this.agentBrowserPane
	}
	private palComputerControl = false
	supportsPalComputerControl(): boolean {
		return this.palComputerControl
	}
	private promptAttachments = false
	private promptOptions = false
	private promptPasted = false
	private promptCommands = false
	/** The engine cannot read this computer's files, so a file goes to it as a copy. */
	noHostFiles = false
	commandList = false
	mentionList = false
	conversationCompaction = false
	private promptReplaces = false
	private retryLastTurn = false
	supportsRetryLastTurn(): boolean {
		return this.retryLastTurn
	}
	private turnRetry = false
	private turnUndo = false
	turnRedo = false
	turnRewind = false
	/** The engine can rewind a conversation in place, and undo and redo it. */
	conversationRewind = false
	turnTakeBack = false
	private agents = false
	/** The engine takes a message the person writes to one of its agents. */
	agentMessage = false
	/** The engine pauses and resumes one project thread (`namzu/agents/pause`). */
	agentPause = false
	/** The engine lists, stops and skips workflow runs. */
	private workflows = false
	supportsWorkflows(): boolean {
		return this.workflows
	}
	supportsAgents(): boolean {
		return this.agents
	}
	toolOutput = false
	toolImage = false
	/** The engine can hand back a picture a person sent, after a restart. */
	attachmentImage = false
	private abandonPaused = false
	/** An older runtime cannot close a paused turn without repeating it. */
	supportsAbandonPaused(): boolean {
		return this.abandonPaused
	}
	private liveInput = false
	supportsLiveInput(): boolean {
		return this.liveInput
	}
	private liveInputWithdraw = false
	/** The engine gives back a live message the reply has not read. */
	supportsLiveInputWithdraw(): boolean {
		return this.liveInputWithdraw
	}
	private livePermissionMode = false
	/** The engine takes a mode change for a turn that is running (an older one only reads it per message). */
	supportsLivePermissionMode(): boolean {
		return this.livePermissionMode
	}
	private questionAnswer = false
	/** The engine takes the person's answer to a question it asked; without it no card is drawn for one. */
	supportsQuestionAnswer(): boolean {
		return this.questionAnswer
	}
	private backgroundCommands = false
	/** The engine can move a command a reply is waiting on to the background. */
	supportsBackgroundCommands(): boolean {
		return this.backgroundCommands
	}
	private shell = false
	/** The engine runs the person's own "!" command in a conversation's folder. */
	supportsShell(): boolean {
		return this.shell
	}
	private conversationAllows = false
	/** The engine keeps the allows this application hands it for a conversation, saving nothing. */
	supportsConversationAllows(): boolean {
		return this.conversationAllows
	}
	private browserRevoke = false
	/** The engine takes back a browser's click-and-type yes when the person revokes it here. */
	supportsBrowserRevoke(): boolean {
		return this.browserRevoke
	}
	private promptSuggestion = false
	/** The host answers a suggested next message after a reply. */
	supportsPromptSuggestion(): boolean {
		return this.promptSuggestion
	}
	private dictationCleanup = false
	/** The host tidies dictated text. */
	supportsDictationCleanup(): boolean {
		return this.dictationCleanup
	}
	private titleSuggestion = false
	/** The host offers a name for a conversation on request. */
	supportsTitleSuggestion(): boolean {
		return this.titleSuggestion
	}
	private sideChat = false
	supportsSideChat(): boolean {
		return this.sideChat
	}
	private goals = false
	supportsGoals(): boolean {
		return this.goals
	}
	private computerSession = false
	supportsComputerSession(): boolean {
		return this.computerSession
	}
	private deniedApps = false
	/** An older runtime sends the Denied apps list only with every other setting. */
	supportsDeniedApps(): boolean {
		return this.deniedApps
	}
	private conversationActions = false
	supportsConversationActions(): boolean {
		return this.conversationActions
	}
	private conversationMove = false
	supportsConversationMove(): boolean {
		return this.conversationMove
	}
	private archiveManagement = false
	supportsArchiveManagement(): boolean {
		return this.archiveManagement
	}
	private archivedOnlyDelete = false
	/** An older runtime cannot check the archive under its own lock. */
	supportsArchivedOnlyDelete(): boolean {
		return this.archivedOnlyDelete
	}
	private archivedConversations = false
	supportsArchivedConversations(): boolean {
		return this.archivedConversations
	}
	private projectUntrust = false
	/** An older runtime has no way to take a folder off the trust list. */
	supportsProjectUntrust(): boolean {
		return this.projectUntrust
	}
	private projectPr = false
	supportsProjectPr(): boolean {
		return this.projectPr
	}
	private projectCommit = false
	private projectPush = false
	supportsProjectPush(): boolean {
		return this.projectPush
	}
	/** A host that predates commit from the desktop does not list its two methods. */
	supportsProjectCommit(): boolean {
		return this.projectCommit
	}
	private limits = false
	/** A host that predates the usage limits feed does not list `namzu/limits/refresh`. */
	supportsLimits(): boolean {
		return this.limits
	}
	private usageReport = false
	/** A host that predates the usage report does not list `namzu/usage/report`. */
	supportsUsageReport(): boolean {
		return this.usageReport
	}
	private projectFolders = false
	/** The engine takes the extra folders a project carries (`namzu/project/folders`). */
	supportsProjectFolders(): boolean {
		return this.projectFolders
	}
	private projectContext = false
	/** The engine takes a project's brief and helper agents choice (`namzu/project/context`). */
	supportsProjectContext(): boolean {
		return this.projectContext
	}
	private projectThreads = false
	/** The engine lists, pauses and stops a project's threads (`namzu/project/threads/*`). */
	supportsProjectThreads(): boolean {
		return this.projectThreads
	}
	private projectThreadsOpen = false
	/** The engine opens a project chat's waiting threads before it replies (`…/threads/open`). */
	supportsProjectThreadsOpen(): boolean {
		return this.projectThreadsOpen
	}
	private sessionFolder = false
	/** The engine takes the folder a conversation was set to work in (`namzu/project/session-folder`). */
	supportsSessionFolder(): boolean {
		return this.sessionFolder
	}
	private projectGit = false
	supportsProjectGit(): boolean {
		return this.projectGit
	}
	private mcpActions = false
	supportsMcpActions(): boolean {
		return this.mcpActions
	}
	private mcpServers = false
	/** A host that predates the tool server list answers neither of its methods. */
	supportsMcpServers(): boolean {
		return this.mcpServers
	}
	private userMcpServers = false
	/** A host that predates the Settings form for tool servers lacks its three methods. */
	supportsUserMcpServers(): boolean {
		return this.userMcpServers
	}
	private connectorTools = false
	supportsConnectorTools(): boolean {
		return this.connectorTools
	}
	private mcpSwitch = false
	/** A host that predates the tool server switch does not list `namzu/mcp/set-enabled`. */
	supportsMcpSwitch(): boolean {
		return this.mcpSwitch
	}
	private skillsList = false
	/** A host that predates the skills list does not list `namzu/skills/list`. */
	supportsSkillsList(): boolean {
		return this.skillsList
	}
	private skillsCatalog = false
	/** A host that predates the skill catalog does not list its three methods. */
	supportsSkillsCatalog(): boolean {
		return this.skillsCatalog
	}
	private skillsManage = false
	/** A host that predates adding skills does not list stage, install, create and remove. */
	supportsSkillsManage(): boolean {
		return this.skillsManage
	}
	private skillsChange = false
	supportsSkillsChange(): boolean {
		return this.skillsChange
	}
	private pluginsManage = false
	/** A host that predates installing plugins does not list the marketplace and plugin methods. */
	supportsPluginsManage(): boolean {
		return this.pluginsManage
	}
	private marketplaceReview = false
	/** A host that predates reading a marketplace before it is added does not list `namzu/marketplaces/review`. */
	supportsMarketplaceReview(): boolean {
		return this.marketplaceReview
	}
	private browserStatus = false
	/** A host that predates the browser status does not list `namzu/browser/status`. */
	supportsBrowserStatus(): boolean {
		return this.browserStatus
	}
	private decisionModel = false
	/** A host that predates the Decision model section does not list its three methods. */
	supportsDecisionModel(): boolean {
		return this.decisionModel
	}
	private decisionLocal = false
	/** The host's own declaration that a decision model can run on this computer (it can download one). */
	supportsDecisionLocal(): boolean {
		return this.decisionLocal
	}
	private decisionSubscription = false
	/** The host's own declaration that a decision model can run through a signed-in subscription. */
	supportsDecisionSubscription(): boolean {
		return this.decisionSubscription
	}
	private decisionOffer = false
	/** A host that predates the offer at the first computer-use step does not list its two methods. */
	supportsDecisionOffer(): boolean {
		return this.decisionOffer
	}
	private decisionSetup = false
	/** A host that predates "Set it up for me" does not list its two methods. */
	supportsDecisionSetup(): boolean {
		return this.decisionSetup
	}
	private hooksAnswer = false
	/** A host that predates the approvals asks nothing and offers no answer. */
	supportsHooksAnswer(): boolean {
		return this.hooksAnswer
	}
	private hooksView = false
	/** A host that predates the hooks view does not list `namzu/hooks/list`. */
	supportsHooksView(): boolean {
		return this.hooksView
	}
	private scheduleView = false
	/** A host that predates the Scheduled screen does not list the four `namzu/schedule/*` reads. */
	supportsScheduleView(): boolean {
		return this.scheduleView
	}
	private scheduleActions = false
	/** A host that predates the Scheduled screen's actions does not list the four action methods. */
	supportsScheduleActions(): boolean {
		return this.scheduleActions
	}
	private scheduleConfirmation = false
	/** A host that predates in-app confirmation does not list `namzu/schedule/confirm`. */
	supportsScheduleConfirm(): boolean {
		return this.scheduleConfirmation
	}
	private scheduleAsking = false
	/** A host that predates answering waiting runs does not list `namzu/schedule/ask`. */
	supportsScheduleAsk(): boolean {
		return this.scheduleAsking
	}
	private scheduleAllowed = false
	/** A host that predates rules allowed from an approval does not list their removal. */
	supportsScheduleAllowed(): boolean {
		return this.scheduleAllowed
	}
	private scheduleEditing = false
	/** A host that predates changing a task from its form does not list `namzu/schedule/edit/*`. */
	supportsScheduleEdit(): boolean {
		return this.scheduleEditing
	}
	private scheduleResultReading = false
	supportsScheduleResults(): boolean {
		return this.scheduleResultReading
	}
	private scheduleCreation = false
	supportsScheduleCreate(): boolean {
		return this.scheduleCreation
	}
	private scheduleServiceSwitch = false
	/** A host that predates the service switch does not list `namzu/schedule/service/set`. */
	supportsScheduleServiceSwitch(): boolean {
		return this.scheduleServiceSwitch
	}
	private standingInstructions = false
	supportsStandingInstructions(): boolean {
		return this.standingInstructions
	}
	private savedMemory = false
	supportsSavedMemory(): boolean {
		return this.savedMemory
	}
	private contextPanel = false
	/** A host that predates the context panel does not list `namzu/session/context`. */
	supportsContextPanel(): boolean {
		return this.contextPanel
	}
	private autoCompactSize = false
	/** A host that predates picking a summary size does not list the method that keeps it. */
	supportsAutoCompactSize(): boolean {
		return this.autoCompactSize
	}
	private extensions = false
	/** A host that predates extensions does not list their methods. */
	supportsExtensions(): boolean {
		return this.extensions
	}
	private savedFolders = false
	/** The engine searches and exports the saved chats of folders it was not started in. */
	supportsSavedFolders(): boolean {
		return this.savedFolders
	}
	private libraryFiles = false
	supportsLibraryFiles(): boolean {
		return this.libraryFiles
	}
	private folderDates = false
	/** The engine says when the chats of other folders were last used. */
	supportsFolderDates(): boolean {
		return this.folderDates
	}
	private folderHistory = false
	/** The engine tells a saved chat of a folder it was not started in. */
	supportsFolderHistory(): boolean {
		return this.folderHistory
	}
	private recentHistory = false
	/** The engine tells the newest turns of a long conversation before the whole of it. */
	supportsRecentHistory(): boolean {
		return this.recentHistory
	}
	private conversationSearch = false
	supportsConversationSearch(): boolean {
		return this.conversationSearch
	}
	private projectChanges = false
	private projectBlame = false
	private setupImport = false
	supportsSetupImport(): boolean {
		return this.setupImport
	}
	private projectRepositories = false
	supportsProjectRepositories(): boolean {
		return this.projectRepositories
	}
	/** A host that predates line history names no commit for any line. */
	supportsProjectBlame(): boolean {
		return this.projectBlame
	}
	private projectStage = false
	/** A host that predates staging from Changes lists neither half apart and writes nothing. */
	supportsProjectStage(): boolean {
		return this.projectStage
	}
	private projectPrReview = false
	/** A host that predates the pull request panel reads no check names and no comments. */
	supportsProjectPrReview(): boolean {
		return this.projectPrReview
	}
	private projectPrAction = false
	/** A host that predates it marks ready, merges and answers nothing. */
	supportsProjectPrAction(): boolean {
		return this.projectPrAction
	}
	private projectBranches = false
	/** A host that predates branch switching lists no branches and switches none. */
	supportsProjectBranches(): boolean {
		return this.projectBranches
	}
	private projectWorktreeBase = false
	/** A host that predates the question is asked for the whole list instead. */
	supportsProjectWorktreeBase(): boolean {
		return this.projectWorktreeBase
	}
	private projectReview = false
	/** A host that predates reviews from the app composes none. */
	supportsProjectReview(): boolean {
		return this.projectReview
	}
	private projectAutoVerify = false
	supportsProjectAutoVerify(): boolean {
		return this.projectAutoVerify
	}
	private devServers = false
	supportsDevServers(): boolean {
		return this.devServers
	}
	private devServerFind = false
	/** A host that predates it finds no server from the project's files. */
	supportsDevServerFind(): boolean {
		return this.devServerFind
	}
	private devServerRest = false
	/** A host that predates it leaves a server running however long nobody looks. */
	supportsDevServerRest(): boolean {
		return this.devServerRest
	}
	private customEndpoints = false
	supportsCustomEndpoints(): boolean {
		return this.customEndpoints
	}
	private providerSignIn = false
	supportsProviderSignIn(): boolean {
		return this.providerSignIn
	}
	private providerSignOut = false
	supportsProviderSignOut(): boolean {
		return this.providerSignOut
	}
	private providerSetup = false
	supportsProviderSetup(): boolean {
		return this.providerSetup
	}
	supportsProjectChanges(): boolean {
		return this.projectChanges
	}
	private terminals = false
	/** A host that predates host terminals answers none of the `namzu/terminal/*` methods. */
	supportsTerminals(): boolean {
		return this.terminals
	}
	private orderedTerminalOutput = false
	/** The host can start a terminal whose output arrives in the order it was written. */
	supportsOrderedTerminalOutput(): boolean {
		return this.orderedTerminalOutput
	}
	private terminalConsoleClose = false
	/** The host can close an ended terminal's console for a person who closes it. */
	supportsTerminalConsoleClose(): boolean {
		return this.terminalConsoleClose
	}
	private tasks = false
	supportsTasks(): boolean {
		return this.tasks
	}
	supportsTurnRetry(): boolean {
		return this.turnRetry
	}
	supportsTurnUndo(): boolean {
		return this.turnUndo
	}
	supportsPromptOptions(): boolean {
		return this.promptOptions
	}
	private permissionModes: readonly ('bypass' | 'classify')[] | undefined
	/**
	 * The newer review modes this engine applies per prompt, as it advertised them.
	 * `undefined` is an engine that sends no list (an older one): the app keeps its
	 * own list; an empty list means the engine's settings close both.
	 */
	promptPermissionModes(): readonly ('bypass' | 'classify')[] | undefined {
		return this.permissionModes
	}
	/** The engine sets pasted stretches of a prompt apart from the person's own words. */
	supportsPromptPasted(): boolean {
		return this.promptPasted
	}
	/** The engine runs the command a submitted line names. */
	supportsPromptCommands(): boolean {
		return this.promptCommands
	}
	/** A prompt may take the place of the person's last message. */
	supportsPromptReplaces(): boolean {
		return this.promptReplaces
	}
	supportsPromptAttachments(): boolean {
		return this.promptAttachments
	}
	private child?: ChildProcessWithoutNullStreams
	/**
	 * The unfinished last line, kept as the chunks it arrived in. Joining them only when its newline
	 * arrives matters: searching a concatenated buffer flattens it on every chunk, which is quadratic
	 * in the frame size (a frame carrying a 3 MiB image arrives in about eighty chunks).
	 */
	private partial: string[] = []
	private partialLength = 0
	private sequence = 0
	private diagnostic = ''
	private stderrBuffer = ''
	private closed = false
	private expectedClose = false
	private processClosed = false
	private shutdown?: Promise<void>
	/** When the engine last sent anything at all; a silent loop is the sign of a stuck engine. */
	private lastInboundAt = 0
	private readonly slowRequests = new Set<number>()
	/** True from the moment the engine process is being put to sleep until it is woken or closed. */
	private sleeping = false
	private wakeRun?: Promise<void>
	private waker?: () => Promise<void>
	/** When the person or the app last used this engine; passive reads do not count. */
	private activityAt = Date.now()
	private readonly pending = new Map<
		number,
		{
			method: string
			resolve(value: unknown): void
			reject(error: Error): void
			timer?: ReturnType<typeof setTimeout>
		}
	>()
	constructor(
		readonly cwd: string,
		private readonly command: RuntimeCommand,
		private readonly diagnostics?: DesktopDiagnosticSink,
	) {
		super()
	}
	private report(event: DesktopDiagnosticEvent, context: DesktopDiagnosticContext = {}): void {
		try {
			this.diagnostics?.record(event, {
				...context,
				connection: this.connection,
			})
		} catch {
			/* A host diagnostic sink cannot break transport ownership. */
		}
	}
	private consumeStderr(text: string): void {
		this.diagnostic = (this.diagnostic + text).slice(-16_000)
		this.stderrBuffer += text
		let newline = this.stderrBuffer.indexOf('\n')
		while (newline !== -1) {
			const line = this.stderrBuffer.slice(0, newline).trim()
			this.stderrBuffer = this.stderrBuffer.slice(newline + 1)
			if (line) this.reportStderr(line)
			newline = this.stderrBuffer.indexOf('\n')
		}
		if (this.stderrBuffer.length > 16_000) {
			this.report('cli_stderr', {
				bytes: Buffer.byteLength(this.stderrBuffer),
				...desktopStderrDetails(this.stderrBuffer.slice(0, 16_000)),
			})
			this.stderrBuffer = ''
		}
	}
	/** The last of what the host wrote to stderr, with paths taken out. */
	private stderrTail(): string {
		const lines = this.diagnostic
			.slice(-1_200)
			.split(/\r?\n/)
			.map((line) => scrub(line.trim(), [], 300))
			.filter(Boolean)
		let tail = ''
		for (let i = lines.length - 1; i >= 0; i--) {
			const next = tail ? `${lines[i]} | ${tail}` : lines[i]
			if (next.length > 300) break
			tail = next
		}
		return tail || (lines.at(-1) ?? '').slice(-300)
	}
	/** Which program ran with which arguments, and what it said last; paths are scrubbed. */
	private closeDetail(command: RuntimeCommand, tail: string): string {
		const run = scrub([command.program, ...command.args].join(' '), [], 250)
		return `${run}${tail ? ` :: ${tail}` : ''}`
	}
	private flushStderr(): void {
		const line = this.stderrBuffer.trim()
		this.stderrBuffer = ''
		if (line) this.reportStderr(line)
	}
	/** The app's log keeps no text of a line, but it keeps the figures of a permission check. */
	private reportStderr(line: string): void {
		const check = desktopPermissionCheck(line)
		if (check) this.report('permission_check', check)
		else
			this.report('cli_stderr', {
				bytes: Buffer.byteLength(line),
				...desktopStderrDetails(line),
			})
	}
	/** True while a start on a fetched engine may be answered by another try: failures are held back. */
	private quiet = false
	private suppressed?: Error
	/** A close was asked for from outside: no further attempt is started, whatever it resets. */
	private retired = false
	/** A failed attempt's process on its way out; a close waits for it too. */
	private discarding?: Promise<unknown>
	/** Which spawned process the handlers still speak for; a discarded attempt's are ignored. */
	private generation = 0
	private run?: HostRun
	/** Set once, when the live process ends, even if that is before the launcher handed over `run`. */
	private exitReport?: { unexpected: boolean }

	/** What this start alone is asked to tell first, whichever attempt of it does. */
	private firstRead?: FirstRead

	async start(firstRead?: FirstRead): Promise<void> {
		if (this.child || this.closed) throw new Error('This connection cannot be started twice.')
		if (this.command.ready) {
			await this.command.ready
			if (this.closed) throw new ExpectedRuntimeCloseError()
		}
		this.firstRead = firstRead
		try {
			await this.launch()
		} finally {
			this.firstRead = undefined
		}
	}
	private async launch(): Promise<void> {
		const launcher = this.command.launcher
		if (!launcher) return this.startOn(this.command)
		try {
			const run = await launcher.start(
				async (spec, info) => {
					await this.discardAttempt()
					if (this.retired) throw new ExpectedRuntimeCloseError()
					this.quiet = info.retryable
					await this.startOn({ ...this.command, ...spec })
					this.quiet = false
				},
				// A folder that has gone, or a close the app asked for, is not the engine's fault.
				(error) => !(error instanceof ExpectedRuntimeCloseError) && existsSync(this.cwd),
			)
			this.run = run
			// A host that ended while the launcher was still recording its start is reported now.
			if (this.exitReport) run.exited(this.exitReport.unexpected)
		} catch (error) {
			this.quiet = false
			const held = this.suppressed
			this.suppressed = undefined
			if (held) this.emit('closed', held)
			throw error
		}
	}

	/** The live process ended: the launcher is told once, and whether the app asked for it. */
	private reportExit(): void {
		if (this.exitReport) return
		this.exitReport = { unexpected: !this.expectedClose }
		this.run?.exited(this.exitReport.unexpected)
	}

	/** Ends a failed attempt's process and forgets its state, so the connection can start afresh. */
	private async discardAttempt(): Promise<void> {
		const child = this.child
		if (!child) return
		// One that never started, or is already over, has nothing to wait for.
		const over =
			!child.pid || this.processClosed || child.exitCode !== null || child.signalCode !== null
		const exited = over ? undefined : new Promise((resolve) => child.once('exit', resolve))
		this.generation++
		for (const entry of this.pending.values()) clearTimeout(entry.timer)
		this.pending.clear()
		this.child = undefined
		this.closed = this.retired
		this.expectedClose = false
		this.processClosed = false
		this.shutdown = undefined
		this.partial = []
		this.partialLength = 0
		this.stderrBuffer = ''
		this.diagnostic = ''
		this.suppressed = undefined
		this.exitReport = undefined
		try {
			child.stdin.end()
			child.kill()
		} catch {
			// already gone
		}
		if (!exited) return
		// The next engine starts only after this one is gone: two would share the person's home.
		const force = setTimeout(() => child.kill('SIGKILL'), 1_000)
		this.discarding = exited
		await exited
		this.discarding = undefined
		clearTimeout(force)
	}

	private async startOn(command: RuntimeCommand): Promise<void> {
		const generation = ++this.generation
		const merged = command.extraEnv
			? { ...(command.env ?? process.env), ...command.extraEnv }
			: (command.env ?? process.env)
		const transformed = command.transformEnv ? command.transformEnv(merged) : merged
		const env = transformed instanceof Promise ? await transformed : transformed
		// Closed while the environment was made: no process is started for nobody.
		if (this.closed) throw new ExpectedRuntimeCloseError()
		const child = spawn(command.program, command.args, {
			cwd: this.cwd,
			env: this.firstRead ? { ...env, [FIRST_READ_VARIABLE]: this.firstRead.sessionId } : env,
			stdio: 'pipe',
			shell: false,
			windowsHide: true,
		})
		this.child = child
		this.engineNumber = ++enginesStarted
		this.report('cli_started')
		const decoder = new StringDecoder('utf8')
		child.stdout.on('data', (chunk: Buffer) => {
			if (generation === this.generation)
				mainActivity.run('engineMessage', () => this.consume(decoder.write(chunk)))
		})
		const stderrDecoder = new StringDecoder('utf8')
		child.stderr.on('data', (chunk: Buffer) => {
			if (generation === this.generation) this.consumeStderr(stderrDecoder.write(chunk))
		})
		let stderrEnded = false
		const finishStderr = () => {
			if (stderrEnded) return
			stderrEnded = true
			this.consumeStderr(stderrDecoder.end())
			this.flushStderr()
		}
		child.stderr.once('end', finishStderr)
		child.on('error', (error) => {
			if (generation !== this.generation) return
			this.fail(error)
			this.reportExit()
		})
		child.on('close', (exitCode) => {
			if (generation !== this.generation) return
			finishStderr()
			this.processClosed = true
			const tail = exitCode === 0 ? '' : this.stderrTail()
			this.report('cli_closed', {
				exitCode,
				...(exitCode === 0 ? {} : { detail: this.closeDetail(command, tail) }),
			})
			this.fail(
				new Error(
					exitCode === null || exitCode === 0
						? 'The Namzu connection closed.'
						: `The Namzu connection closed: the host exited with code ${exitCode}${tail ? `: ${tail}` : ''}`,
				),
			)
			this.reportExit()
		})
		const result = (await this.request(
			'initialize',
			desktopInitializeParams(command.clientVersion, command.capabilities?.()),
			30_000,
		)) as AcpInitializeResult
		// It answered and broke in the same breath: this start failed, whoever asked for it.
		if (this.closed) throw new Error('The Namzu connection closed.')
		this.promptAttachments = result.promptAttachments === true
		this.promptOptions = result.promptOptions === true
		this.permissionModes = Array.isArray(result.promptPermissionModes)
			? result.promptPermissionModes.filter((mode) => mode === 'bypass' || mode === 'classify')
			: undefined
		this.promptPasted = result.promptPasted === true
		this.promptCommands = result.promptCommands === true
		this.noHostFiles = result.noHostFiles === true
		this.promptReplaces = result.promptReplaces === true
		const offers = (group: OptionalExtensionGroup): boolean =>
			OPTIONAL_EXTENSION_GROUPS[group].every((method) => result.extensions?.includes(method))
		this.tasks = offers('tasks')
		this.palCommunication = offers('palCommunication')
		this.sideChat = offers('sideChat')
		this.goals = offers('goals')
		this.computerSession = offers('computerSession')
		this.deniedApps = offers('deniedApps')
		this.promptSuggestion = offers('promptSuggestion')
		this.dictationCleanup = offers('dictationCleanup')
		this.conversationActions = offers('conversationActions')
		this.titleSuggestion = offers('titleSuggestion')
		this.conversationMove = offers('conversationMove')
		this.archivedConversations = offers('archivedConversations')
		this.archiveManagement = offers('archiveManagement')
		this.archivedOnlyDelete = offers('archivedOnlyDelete')
		this.terminals = offers('terminals')
		this.orderedTerminalOutput = offers('terminalOrderedOutput')
		this.terminalConsoleClose = offers('terminalCloseConsole')
		this.providerSetup = offers('providerSetup')
		this.customEndpoints = offers('customEndpoints')
		this.providerSignIn = offers('providerSignIn')
		this.providerSignOut = offers('providerSignOut')
		this.projectFolders = offers('projectFolders')
		this.projectContext = offers('projectContext')
		this.projectThreads = offers('projectThreads')
		this.projectThreadsOpen = offers('projectThreadsOpen')
		this.sessionFolder = offers('sessionFolder')
		this.projectGit = offers('projectGit')
		this.limits = offers('limits')
		this.usageReport = offers('usageReport')
		this.projectCommit = offers('projectCommit')
		this.projectPush = offers('projectPush')
		this.projectPr = offers('projectPr')
		this.mcpActions = offers('mcpActions')
		this.mcpServers = offers('mcpServers')
		this.userMcpServers = offers('userMcpServers')
		this.mcpSwitch = offers('mcpSwitch')
		this.connectorTools = offers('connectorTools')
		this.skillsList = offers('skillsList')
		this.skillsCatalog = offers('skillsCatalog')
		this.skillsManage = offers('skillsManage')
		this.skillsChange = offers('skillsChange')
		this.pluginsManage = offers('pluginsManage')
		this.marketplaceReview = offers('marketplaceReview')
		this.browserStatus = offers('browserStatus')
		this.decisionModel = offers('decisionModel')
		this.decisionLocal = offers('decisionLocal')
		this.decisionSubscription = offers('decisionSubscription')
		this.decisionOffer = offers('decisionOffer')
		this.decisionSetup = offers('decisionSetup')
		this.hooksView = offers('hooksView')
		this.hooksAnswer = offers('hooksAnswer')
		this.scheduleView = offers('scheduleView')
		this.scheduleActions = offers('scheduleActions')
		this.scheduleServiceSwitch = offers('scheduleService')
		this.scheduleCreation = offers('scheduleCreate')
		this.scheduleConfirmation = offers('scheduleConfirm')
		this.scheduleAsking = offers('scheduleAsk')
		this.scheduleAllowed = offers('scheduleAllowed')
		this.scheduleEditing = offers('scheduleEdit')
		this.scheduleResultReading = offers('scheduleResults')
		this.standingInstructions = offers('standingInstructions')
		this.savedMemory = offers('savedMemory')
		this.contextPanel = offers('contextPanel')
		this.autoCompactSize = offers('autoCompactSize')
		this.extensions = offers('extensions')
		this.conversationSearch = offers('conversationSearch')
		this.savedFolders = offers('savedFolders')
		this.folderDates = offers('folderDates')
		this.folderHistory = offers('folderHistory')
		this.recentHistory = offers('recentHistory')
		this.libraryFiles = offers('libraryFiles')
		this.projectUntrust = offers('projectUntrust')
		this.projectChanges = offers('projectChanges')
		this.projectBlame = offers('projectBlame')
		this.projectRepositories = offers('projectRepositories')
		this.setupImport = offers('setupImport')
		this.projectStage = offers('projectStage')
		this.projectBranches = offers('projectBranches')
		this.projectWorktreeBase = offers('projectWorktreeBase')
		this.projectReview = offers('projectReview')
		this.projectAutoVerify = offers('projectAutoVerify')
		this.devServers = offers('devServers')
		this.devServerFind = offers('devServerFind')
		this.devServerRest = offers('devServerRest')
		this.projectPrReview = offers('projectPrReview')
		this.projectPrAction = offers('projectPrAction')
		this.turnRetry = offers('turnRetry')
		this.retryLastTurn = offers('retryLastTurn')
		this.abandonPaused = offers('abandonPaused')
		this.turnUndo = offers('turnUndo')
		this.turnRedo = offers('turnRedo')
		this.turnRewind = offers('turnRewind')
		this.conversationRewind = offers('conversationRewind')
		this.turnTakeBack = offers('turnTakeBack')
		this.commandList = offers('commandList')
		this.mentionList = offers('mentionList')
		this.conversationCompaction = offers('conversationCompaction')
		this.agents = offers('agents')
		this.agentMessage = offers('agentMessage')
		this.agentPause = offers('agentPause')
		this.workflows = offers('workflows')
		this.toolOutput = offers('toolOutput')
		this.toolImage = offers('toolImage')
		this.attachmentImage = offers('attachmentImage')
		this.liveInput = offers('liveInput')
		this.liveInputWithdraw = offers('liveInputWithdraw')
		this.livePermissionMode = offers('livePermissionMode')
		this.questionAnswer = offers('questionAnswer')
		this.browserRevoke = offers('browserRevoke')
		this.backgroundCommands = offers('backgroundCommands')
		this.shell = offers('shell')
		this.conversationAllows = offers('conversationAllows')
		this.pals = offers('pals')
		this.palInboxStart = offers('palInboxStart')
		this.palComputerControl = offers('palComputerControl')
		this.agentBrowserPane = offers('agentBrowserPane')
		if (
			result.agentInfo?.name !== 'namzu' ||
			!REQUIRED_EXTENSIONS.every((method) => result.extensions?.includes(method))
		) {
			this.shut()
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that supports the desktop application.',
			)
		}
	}
	private unstarted = false
	/**
	 * Takes this connection without starting its engine: asleep from the start, so the first request
	 * starts it. Until then nothing is known of what the engine can do.
	 */
	startAsleep(): void {
		this.sleeping = true
		this.unstarted = true
	}
	/** Never started. `ready()` before asking what the engine supports. */
	isDormant(): boolean {
		return this.unstarted
	}
	/** Resolves once the engine is up, starting it when it sleeps. */
	ready(): Promise<void> {
		return this.sleeping || this.wakeRun ? (this.wakeRun ?? this.wake()) : Promise.resolve()
	}
	/** What to do right after a woken engine has initialised, before the request that woke it goes out. */
	onWake(waker: () => Promise<void>): void {
		this.waker = waker
	}
	isSleeping(): boolean {
		return this.sleeping
	}
	/** The Namzu command line version of the engine this connection runs on, when it is known. */
	engineCommandLine(): string | undefined {
		return this.run?.commandLine
	}
	/** Requests sent and not yet answered. */
	pendingCount(): number {
		return this.pending.size
	}
	/** A passive read found work going on: the engine is in use after all. */
	keepAwake(): void {
		this.activityAt = Date.now()
	}
	/** The last time the engine was asked for something that is not a passive read, or spoke. */
	lastActivityAt(): number {
		return this.activityAt
	}
	/**
	 * Stops the engine process and keeps this connection: the next request starts it again and
	 * waits for it. Refused (false) while a request is open, so nothing in flight is cut off.
	 * Nobody hears a `closed` event: to everything above, the connection is still there.
	 */
	async sleep(reason: 'idle' | 'cap' | 'memory' | 'restored' = 'idle'): Promise<boolean> {
		if (this.sleeping || this.wakeRun || this.closed || !this.child || this.shutdown) return false
		if (this.pending.size > 0) return false
		this.sleeping = true
		this.report('engine_stopped', { reason })
		try {
			await this.shut()
		} catch (error) {
			// A process that would not stop is not asleep: it is closed the ordinary way, loudly.
			this.sleeping = false
			this.emit('closed', error instanceof Error ? error : new Error(String(error)))
			throw error
		}
		return true
	}
	private wake(): Promise<void> {
		this.wakeRun ??= waking.run(true, async () => {
			try {
				await this.shutdown?.catch(() => undefined)
				// Closed for good while the old process was ending: nothing is started.
				if (!this.sleeping || this.retired) throw new ExpectedRuntimeCloseError()
				this.child = undefined
				this.closed = false
				this.expectedClose = false
				this.processClosed = false
				this.shutdown = undefined
				this.partial = []
				this.partialLength = 0
				this.stderrBuffer = ''
				this.diagnostic = ''
				this.suppressed = undefined
				this.exitReport = undefined
				this.run = undefined
				this.slowRequests.clear()
				this.report('engine_woke')
				await this.start()
				this.sleeping = false
				this.activityAt = Date.now()
				await this.waker?.()
				this.unstarted = false
			} catch (error) {
				const failure = error instanceof Error ? error : new Error(String(error))
				const over = !this.sleeping || this.retired
				this.sleeping = false
				if (!over) {
					// A start that failed said nothing while it was asleep: everyone hears of it now, once.
					this.closed = false
					this.fail(failure)
				}
				throw failure
			} finally {
				this.wakeRun = undefined
			}
		})
		return this.wakeRun
	}
	request(
		method: string,
		params: Record<string, unknown> = {},
		timeoutMs = 30_000,
	): Promise<unknown> {
		if ((this.sleeping || this.wakeRun) && !waking.getStore())
			return (this.wakeRun ?? this.wake()).then(() => this.request(method, params, timeoutMs))
		if (!PASSIVE_METHODS.has(method)) this.activityAt = Date.now()
		const id = ++this.sequence
		if (this.closed || !this.child) {
			const error = this.expectedClose
				? new ExpectedRuntimeCloseError()
				: new Error(ENGINE_NOT_CONNECTED)
			if (!this.expectedClose)
				this.report('cli_request_failed', {
					operation: method,
					request: id,
					error,
				})
			return Promise.reject(error)
		}
		return new Promise((resolve, reject) => {
			const entry: {
				method: string
				resolve(value: unknown): void
				reject(error: Error): void
				timer?: ReturnType<typeof setTimeout>
			} = { method, resolve, reject }
			const startedAt = Date.now()
			// A request the engine takes long to answer is first "slow" (a quiet state, nothing
			// failed) and only after a further wait "not answering". A short caller-chosen limit is
			// that caller's own and has no slow stage.
			const staged = timeoutMs >= SLOW_AFTER_MS
			const give = () => {
				this.pending.delete(id)
				this.slowRequests.delete(id)
				// Anything the engine said since the request went out says its loop is alive: the
				// request is slow, the engine is not gone, and restarting it would lose work.
				// A caller's own short limit is not evidence of a stuck engine (a quiet engine can be
				// busy for longer than that on one slow step), so only the staged wait may restart it.
				const alive = !staged || this.lastInboundAt > startedAt
				const error = alive ? new EngineSlowError() : new EngineNotAnsweringError()
				this.report('cli_request_failed', { operation: method, request: id, error })
				reject(error)
				this.emit('request-timeout', { alive })
			}
			if (timeoutMs > 0) {
				entry.timer = setTimeout(() => {
					if (!staged) return give()
					this.slowRequests.add(id)
					this.report('cli_request_slow', { operation: method, request: id })
					this.emit('request-slow', { operation: method })
					entry.timer = setTimeout(give, NOT_ANSWERING_AFTER_MS)
				}, timeoutMs)
			}
			this.pending.set(id, entry)
			this.write({ jsonrpc: '2.0', id, method, params })
		})
	}
	answer(id: string | number, result: unknown): void {
		this.write({ jsonrpc: '2.0', id, result })
	}
	/** Answers a request of the host with an error: plain words, and a stable word to pick wording by. */
	answerError(id: string | number, code: number, message: string, reason?: string): void {
		this.write({
			jsonrpc: '2.0',
			id,
			error: { code, message, ...(reason ? { data: { code: reason } } : {}) },
		})
	}
	/** Says something to the host that needs no answer. */
	notify(method: string, params: Record<string, unknown>): void {
		this.write({ jsonrpc: '2.0', method, params })
	}
	private write(value: unknown): void {
		if (!this.child || this.closed) return
		this.child.stdin.write(`${JSON.stringify(value)}\n`, (error) => {
			if (error) this.fail(error)
		})
	}
	private toldFirst(params: unknown): void {
		const { sessionId, history } = (params ?? {}) as { sessionId?: unknown; history?: unknown }
		const asked = this.firstRead
		if (!asked || asked.sessionId !== sessionId) return
		this.firstRead = undefined
		asked.tell(history)
	}
	private consume(text: string): void {
		if (this.closed) return
		if (this.partialLength + text.length > MAX_FRAME) {
			this.fail(
				new Error(
					'Namzu received more data than it could handle, so the connection was reset. Try again.',
				),
			)
			this.shut()
			return
		}
		let rest = text
		let newline = rest.indexOf('\n')
		while (newline !== -1) {
			const line = (this.partial.join('') + rest.slice(0, newline)).trim()
			this.partial = []
			this.partialLength = 0
			rest = rest.slice(newline + 1)
			try {
				if (line) {
					this.lastInboundAt = Date.now()
					const frame = JSON.parse(line) as Record<string, unknown>
					// Whatever the engine says of its own accord is use; the answer to a passive read is not.
					if (typeof frame?.method === 'string') this.activityAt = this.lastInboundAt
					if (!frame || frame.jsonrpc !== '2.0')
						throw new Error(
							'Namzu got a reply it couldn’t read, so the connection was reset. Try again.',
						)
					if (frame.method === FIRST_READ_NOTIFICATION) this.toldFirst(frame.params)
					else if (typeof frame.method === 'string') this.emit('frame', frame)
					else if (typeof frame.id === 'number') {
						const entry = this.pending.get(frame.id)
						if (entry) {
							clearTimeout(entry.timer)
							this.pending.delete(frame.id)
							if (!PASSIVE_METHODS.has(entry.method)) this.activityAt = this.lastInboundAt
							if (this.slowRequests.delete(frame.id)) this.emit('request-recovered')
							if (frame.error) {
								const error = new Error(
									String((frame.error as { message?: unknown }).message ?? 'Namzu request failed.'),
								)
								// The engine answered: it did not do this. A lost connection says nothing of that.
								Object.assign(error, { answered: true })
								// A stable code the engine attached; Desktop words the failure by it.
								const engineCode = (frame.error as { data?: { code?: unknown } }).data?.code
								if (typeof engineCode === 'string') Object.assign(error, { engineCode })
								const stop = stopContext(
									(frame.error as { data?: { stopDetail?: unknown } }).data?.stopDetail,
								)
								// The prompt never reached its conversation: nothing was recorded.
								if ((frame.error as { data?: { notSent?: unknown } }).data?.notSent === true)
									Object.assign(error, { notSent: true })
								this.report('cli_request_failed', {
									operation: entry.method,
									request: frame.id,
									error,
									...(stop ? { stopKind: 'error', ...stop } : {}),
									rpcCode:
										typeof (frame.error as { code?: unknown }).code === 'number'
											? (frame.error as { code: number }).code
											: undefined,
								})
								entry.reject(error)
							} else {
								if (
									TURN_METHODS.has(entry.method) &&
									frame.result &&
									typeof frame.result === 'object'
								) {
									const result = frame.result as {
										stopReason?: unknown
										reason?: unknown
										stopDetail?: unknown
									}
									const stop = stopContext(result.stopDetail)
									// A pause a failure caused answers as `cancelled`; only its detail tells.
									const failedPause = result.reason === 'paused' && stop !== undefined
									const failed =
										result.stopReason === 'error' && (entry.method === 'session/prompt' || stop)
									if (failed || failedPause)
										this.report('cli_turn_failed', {
											operation: entry.method,
											request: frame.id,
											reason: 'turn-failed',
											...(stop
												? {
														stopKind: typeof result.reason === 'string' ? result.reason : 'error',
														...stop,
													}
												: {}),
										})
								}
								entry.resolve(frame.result)
							}
						}
					}
				}
			} catch (error) {
				this.fail(error instanceof Error ? error : new Error(String(error)))
				this.shut()
				return
			}
			newline = rest.indexOf('\n')
		}
		if (rest) {
			this.partial.push(rest)
			this.partialLength += rest.length
		}
	}
	private fail(error: Error, expected = false): void {
		if (!this.closed && !expected) this.report('cli_transport_failed', { error })
		const failure = expected ? new ExpectedRuntimeCloseError() : error
		for (const [request, entry] of this.pending) {
			if (!expected)
				this.report('cli_request_failed', {
					operation: entry.method,
					request,
					error,
				})
			clearTimeout(entry.timer)
			entry.reject(failure)
		}
		this.pending.clear()
		// A quiet "still working" notice must not outlive the connection it was about.
		if (this.slowRequests.size > 0) {
			this.slowRequests.clear()
			this.emit('request-recovered')
		}
		if (!this.closed) {
			this.closed = true
			// While a start may still be retried on another engine, nobody hears of the failure yet.
			if (this.quiet) this.suppressed = error
			else if (!this.sleeping) this.emit('closed', error)
		}
	}
	/** Ends the connection for good. */
	close(): Promise<void> {
		this.retired = true
		return this.shut()
	}
	/** Ends the process; a start under way may still try another, and a sleeping one can wake. */
	private shut(): Promise<void> {
		if (this.sleeping && !this.wakeRun && (this.shutdown || !this.child)) {
			// Closed for good while asleep: it stays down, and nothing wakes it again.
			this.sleeping = false
			this.expectedClose = true
			if (!this.shutdown) this.closed = true
			return this.shutdown ?? Promise.resolve()
		}
		if (this.shutdown) return this.shutdown
		if (!this.closed) this.expectedClose = true
		this.fail(new ExpectedRuntimeCloseError(), true)
		const child = this.child
		if (!child?.pid || this.processClosed)
			return this.discarding ? this.discarding.then(() => undefined) : Promise.resolve()
		const shutdown = new Promise<void>((resolve, reject) => {
			let kill: ReturnType<typeof setTimeout> | undefined
			const finish = () => {
				clearTimeout(terminate)
				clearTimeout(kill)
				resolve()
			}
			const terminate = setTimeout(() => {
				if (process.platform === 'win32') {
					// The npm launcher is a CMD parent. Killing only that wrapper
					// leaves ACP alive and its inherited protocol pipes open.
					// Never target a PID after our owned child has already exited.
					if (child.exitCode !== null || child.signalCode !== null) {
						child.off('close', finish)
						reject(
							new Error(
								'Namzu closed, but part of it kept running. Restart Namzu if this keeps happening.',
							),
						)
						return
					}
					const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
					execFile(
						taskkill,
						['/pid', String(child.pid), '/t', '/f'],
						{ windowsHide: true },
						(error) => {
							if (error && !this.processClosed) {
								child.off('close', finish)
								reject(
									new Error(
										'Namzu couldn’t stop one of its background programs. Close Namzu and open it again.',
										{
											cause: error,
										},
									),
								)
							}
						},
					)
					return
				}
				child.kill()
				kill = setTimeout(() => child.kill('SIGKILL'), 1_000)
				kill.unref()
			}, 5_000)
			terminate.unref()
			child.once('close', finish)
			child.stdin.end()
		})
		this.shutdown = shutdown.catch((error) => {
			// A failed OS tree stop must remain observable and retryable.
			this.shutdown = undefined
			this.report('shutdown_failed', { error })
			throw error
		})
		return this.shutdown
	}
}
