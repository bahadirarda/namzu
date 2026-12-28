/**
 * `namzu schedule __fire`: one scheduled run, as a headless turn in the
 * job's folder. Started only by the daemon (or `schedule run-now` without
 * one), never by hand, and not listed in help.
 *
 * It composes what `exec` composes — trust, the project's config, a new
 * conversation, `createAgentSession`, `send`, the provider wait — without
 * sharing `exec`'s runner: `exec` resolves `prompt` into `auto` because
 * nobody can answer, and a scheduled run must do the opposite. Here every
 * batch that would reach a person is HELD (`SendOptions.reviewHold`): the
 * turn parks durably, the run records `awaiting-approval`, and the operator
 * answers later, in the app or the terminal.
 *
 * With `--resume` the child carries on a run that waited: the same job,
 * session and turn, with the answer the job's state records — a person's, or
 * none, in which case the held calls are declined and the run goes on. It
 * runs under the job's rules, sandbox, folders, browser grant and model, as
 * the first part did.
 *
 * Checks before any model call, each ending the run as `blocked-config` with
 * zero tokens spent: the job still exists at the revision the daemon
 * claimed, is active and still matches its confirmation; the folder is the
 * canonical folder trust was granted for and can be listed; the project's
 * code-executing config is the one confirmed; every permission rule compiles;
 * the pinned provider has a credential in the service's environment.
 *
 * The child's own watchdog enforces the wall clock: the kernel's turn
 * timeout first, then, a minute later, it releases its session lease and
 * exits. The daemon never kills a run by a pid it read from disk.
 */

import { hostname } from 'node:os'
import {
	type CommandShell,
	DECLINED_TOOL_CALL_FEEDBACK,
	type HandBack,
	type Message,
	POWERSHELL_MAX_SCRIPT_CHARS,
	SCHEDULE_SELF_TOOL_NAME,
	asSessionId,
	buildScheduleSelfTool,
	describeSchedule,
	generateTurnId,
	handBackReason,
	hostTimeZone,
	installedScriptShell,
	releaseHeldSessionLeases,
	revealHiddenCharacters,
	scanSchedulePrompt,
} from '@namzu/sdk'
import { pauseWait } from '../../commands/provider-wait.js'
import type { CommandContext } from '../../commands/types.js'
import { commandConfigOptions } from '../../config/command-config-options.js'
import { readFolderEntries, waitingEntriesMessage } from '../../config/folder-entries.js'
import { followRevocations } from '../../config/follow-revocations.js'
import { loadConfig, readPermissionLayers } from '../../config/load.js'
import {
	HOSTS,
	SCHEDULED_EXCLUSIONS,
	capabilityOptionsFromConfig,
	oneTurnSessionOptions,
} from '../../config/session-options.js'
import { resolveTrustedProjectContext } from '../../config/trusted-project-context.js'
import { closeToolServersTurnedOff } from '../../integrations/mcp/switch.js'
import { sanitizeLine, summaryOf } from '../../integrations/notifications/desktop/sanitize.js'
import type { Preferences, ProviderId } from '../../integrations/providers/index.js'
import { wslDistroOfPath } from '../../integrations/providers/wsl-credentials.js'
import {
	closeSessions,
	loadResumableConversation,
	openSessions,
	setTitle,
	startConversation,
} from '../../integrations/sessions/store.js'
import { hardStopReason } from '../../integrations/subagents/hard-stop.js'
import { unattendedTeams } from '../../integrations/teams/unattended.js'
import { cliLogger, createStderrSink, installCliLogging } from '../../logging.js'
import { renewalsSaved } from '../../renewal-state.js'
import { joinText, replyPiece } from '../../reply-text.js'
import type { AgentEvent, ResumePausedParams } from '../../tui/agent.js'
import {
	NOT_ASKED_AGAIN,
	describeTurnInterruption,
	handoffContinuationNote,
	retryAfterMs,
} from '../../tui/turn-interruption.js'
import { CLI_VERSION } from '../../version.js'
import { DEFAULT_WAKE_GATE_CONTEXT_CHARS } from '../build.js'
import { conversationProblem, conversationTaken } from '../conversation.js'
import { abandonParkedTurn } from '../daemon/sessions.js'
import { readDaemonEnv } from '../env.js'
import {
	checkJobFolder,
	checkScratchFolder,
	folderReadable,
	plannedScratchFolder,
} from '../folder.js'
import { type GateRunner, gateContextText, gateEnvironment, gateRefusal, runGate } from '../gate.js'
import { type ScheduledPark, parkToken, readScheduledPark } from '../park.js'
import type { SchedulePaths } from '../paths.js'
import { compileJobPolicy, compileScriptCheckPolicy, withheldTools } from '../policy.js'
import { verifyScheduledScript } from '../script-check.js'
import { scriptShellUnavailableReason } from '../script-shell.js'
import { storedScheduleTimeZone } from '../time-zone.js'

const POWERSHELL_TOO_LONG = `the powershell script is longer than ${POWERSHELL_MAX_SCRIPT_CHARS} characters, which one PowerShell process cannot be given; edit the job and confirm it again`
import { notesBlock } from '../notes-block.js'
import { createScheduleSelfHost } from '../self-host.js'
import { computeProjectDigest, projectDigestChanges } from '../store/digest.js'
import { appendHistory } from '../store/history.js'
import { confirmationHolds, jobSecurityDigest, readJob } from '../store/jobs.js'
import { restoreNotes, takeNotes } from '../store/notes.js'
import { writeRunModel } from '../store/run-model.js'
import { readScriptState } from '../store/script-state.js'
import { pastEndDate, readState, startableByHand } from '../store/state.js'
import {
	type GateSkipKind,
	SCHEDULE_FORMAT_VERSION_CONVERSATION,
	type ScheduleJob,
	type ScheduleRunResult,
	type ScheduleRunStatus,
	type ScheduleRunTrigger,
	type ScheduleTransientFailure,
	continuedConversation,
	runResultVersion,
} from '../types.js'
import { readWatchEvent, watchEventNote } from '../watch/event.js'
import { type BrowserPreflight, browserPreflight } from './browser-preflight.js'
import { CallTally } from './calls.js'
import { keepAwake, keepAwakeChoice } from './keep-awake.js'
import { readRunResult, writeRunResult } from './result.js'
import { type RunEndpoint, type RunEndpointOptions, openRunEndpoint } from './run-endpoint.js'
import { capOutput, runScript } from './run-script.js'
import { parseScriptReport } from './script-report.js'
import { unattendedNote } from './unattended-note.js'
import { parseWakeGateOutput } from './wake-gate.js'

export const HOLD_REASON = 'Scheduled run: waiting for the operator to approve'
/** What the model is told of every call nobody came to approve. */
export const UNANSWERED_FEEDBACK =
	'Nobody answered the request to approve this, so it is declined. Do not get the same content or result another way (another tool, another site or address, or a web search). Carry on with what does not need it, and say in your answer what was left undone.'
/** Recorded on a run that finished after nobody answered. */
export const UNANSWERED_REASON =
	'Nobody answered the approval in time, so that step was declined and the run went on without it.'
/** How long past the turn's own timeout the child waits before it stops itself. */
const WATCHDOG_CLOSE_MS = 5_000
export const WATCHDOG_GRACE_MS = 60_000
/** How long a run's helpers get to save their work once the run's turn closes, unless the job says otherwise. */
export const DEFAULT_SAVE_GRACE_MS = 30_000

/**
 * The save grace a run uses: the job's own, or the default, never more than a quarter of the
 * job's time limit (a short job keeps most of its time). The turn is stopped by this much
 * sooner, so the grace runs inside the job's own `timeoutMs`, not after it.
 */
export function saveGraceFor(budget: {
	readonly timeoutMs: number
	readonly saveGraceMs?: number
}): number {
	const asked = budget.saveGraceMs ?? DEFAULT_SAVE_GRACE_MS
	return Math.max(0, Math.min(asked, Math.floor(budget.timeoutMs / 4)))
}

export interface FireArgs {
	readonly jobId: string
	readonly runId: string
	readonly key: string
	readonly revision: number
	readonly trigger: ScheduleRunTrigger
	readonly scheduledFor?: string
	readonly daemonEpoch?: string
	/** Carry on the run's parked turn instead of starting one. */
	readonly resume?: boolean
}

export function parseFireArgs(argv: readonly string[]): FireArgs | { error: string } {
	const get = (name: string): string | undefined => {
		const at = argv.indexOf(`--${name}`)
		return at >= 0 ? argv[at + 1] : undefined
	}
	const jobId = get('job')
	const runId = get('run')
	const resumed = get('resume')
	const key = resumed ?? get('key')
	const revision = Number(get('revision'))
	const trigger = (get('trigger') ?? 'scheduled') as ScheduleRunTrigger
	if (!jobId || !runId || !key || !Number.isSafeInteger(revision)) {
		return { error: '__fire needs --job, --run, --key and --revision' }
	}
	if (!['scheduled', 'late', 'catch-up', 'manual', 'event'].includes(trigger)) {
		return { error: `__fire: unknown trigger ${trigger}` }
	}
	const scheduledFor = get('scheduled-for')
	const daemonEpoch = get('epoch')
	return {
		jobId,
		runId,
		key,
		revision,
		trigger,
		...(scheduledFor ? { scheduledFor } : {}),
		...(daemonEpoch ? { daemonEpoch } : {}),
		...(resumed ? { resume: true } : {}),
	}
}

/** A sign-in inside a WSL distribution is named by the distribution, not by its home folder. */
function shownPath(path: string | undefined): string {
	if (!path) return ''
	const distro = wslDistroOfPath(path)
	return distro ? `in WSL ${distro}` : path
}

/** Where a credential came from, in words, and whether it is another program's. */
function credentialSource(source: {
	kind: string
	envName?: string
	path?: string
}): {
	text: string
	borrowed: boolean
} {
	switch (source.kind) {
		case 'env':
			return {
				text: `environment variable ${source.envName ?? ''}`.trim(),
				borrowed: false,
			}
		case 'claude-file':
			return {
				text: `Claude Code’s sign-in (${shownPath(source.path)})`,
				borrowed: true,
			}
		case 'codex-file':
			return { text: `Codex’s sign-in (${shownPath(source.path)})`, borrowed: true }
		case 'gemini-file':
			return {
				text: `Gemini CLI’s sign-in (${source.path ?? ''})`,
				borrowed: true,
			}
		case 'stored-gemini-key':
			return {
				text: `namzu’s saved Gemini API key (${source.path ?? ''})`,
				borrowed: false,
			}
		case 'stored-api-key':
			return {
				text: `namzu’s saved API key (${source.path ?? ''})`,
				borrowed: false,
			}
		case 'helper':
			return { text: 'the API key helper command', borrowed: false }
		case 'stored':
			return {
				text: `namzu’s credential store (${source.path ?? ''})`,
				borrowed: false,
			}
		case 'keychain':
			return { text: 'the system keychain', borrowed: true }
		default:
			return { text: source.kind, borrowed: false }
	}
}

export const BORROWED_CREDENTIAL_WARNING =
	'This run used another program’s sign-in. Refreshing it here can race that program’s own refresh; store a credential with `namzu auth login` or daemon.env for unattended runs.'

export interface FireDependencies {
	/** The environment the service gave this process; read, never modified. */
	readonly env?: NodeJS.ProcessEnv
	/** Test seam: the agent module. */
	readonly agent?: Pick<
		typeof import('../../tui/agent.js'),
		'probeAgentSession' | 'createAgentSession'
	>
	/** Test seam: stop the process after the watchdog grace. */
	readonly exit?: (code: number) => void
	readonly now?: () => Date
	/** Test seam: how long past the turn timeout the watchdog waits. */
	readonly graceMs?: number
	/** Test seam: leave the process's logging as it is. */
	readonly keepLogging?: boolean
	/** Test seam: whether the job's browser can run (see `browser-preflight.ts`). */
	readonly browserPreflight?: typeof browserPreflight
	/** Test seam: how a job's gate command is run (a fake gives no real process). */
	readonly gateRunner?: GateRunner
	/** Test seam: how the run tells a person's terminal from a tool a session started. */
	readonly steering?: Pick<RunEndpointOptions, 'parentPid' | 'startedBySession'>
	/** Test seam: how the computer is held awake while the run works. */
	readonly keepAwake?: typeof keepAwake
}

/**
 * Run one fire. Returns the exit code; the result file is the record. Exit
 * codes follow `exec`: 0 completed or parked, 1 failed, 64 usage, 75 the
 * provider stayed unavailable, 77 the folder is not trusted for this job.
 */
/** The kind of passing trouble a failed or paused turn met; undefined when trying again is no use. */
function passingCause(
	event: Extract<AgentEvent, { kind: 'paused' | 'error' }>,
): ScheduleTransientFailure | undefined {
	// Running the job again would repeat what the service already did in the cut reply.
	if (event.providerError?.replayRisk === 'hosted_tool') return undefined
	switch (event.providerError?.kind) {
		case 'network':
			return 'network'
		case 'auth':
			return 'sign-in'
		case 'server':
		case 'throttle':
			return 'provider'
		case undefined:
			return event.failure?.retryable === true ? 'provider' : undefined
		default:
			return undefined
	}
}

export async function runFire(
	ctx: CommandContext,
	paths: SchedulePaths,
	args: FireArgs,
	deps: FireDependencies = {},
): Promise<number> {
	// Held for as long as this process is at work on the run; a run that parks has returned.
	const awake = (deps.keepAwake ?? keepAwake)(keepAwakeChoice(ctx.config), deps.env ?? process.env)
	try {
		return await fireRun(ctx, paths, args, deps)
	} finally {
		awake.release()
	}
}

async function fireRun(
	ctx: CommandContext,
	paths: SchedulePaths,
	args: FireArgs,
	deps: FireDependencies,
): Promise<number> {
	const now = deps.now ?? (() => new Date())
	// The run being carried on, as the scheduler recorded it when it started this child.
	const waited = args.resume ? readState(paths, args.jobId).activeRun : undefined
	const resuming =
		waited?.runId === args.runId && waited.answer && waited.sessionId && waited.projectSlug
			? {
					run: waited,
					answer: waited.answer,
					ref: {
						home: paths.home,
						projectSlug: waited.projectSlug,
						sessionId: waited.sessionId,
					},
				}
			: undefined
	const startedAt = resuming?.run.startedAt ?? now().toISOString()
	if (!deps.keepLogging) installCliLogging(createStderrSink('json'), 'info')
	const log = cliLogger()
	let sessionId: string | undefined = resuming?.ref.sessionId
	let projectSlug: string | undefined = resuming?.ref.projectSlug
	let turnId: string | undefined = resuming?.run.turnId
	// What the earlier parts of a continued run left in its result, read before it is rewritten.
	let before: ScheduleRunResult | undefined
	try {
		before = resuming ? readRunResult(paths, args.jobId, args.runId) : undefined
	} catch {}
	// The run is a turn in the conversation the task was made in; kept through a continued run.
	let inConversation = before?.inConversation === true
	const warnings: string[] = [...(before?.warnings ?? [])]
	const found: { credential?: string } = {}
	let calls = new CallTally()
	if (before) calls.carry(before)
	// `script+agent` only: set once its gate has run, so every finish() from
	// here on — whichever status the rest of this function reaches — carries
	// it, the same way sessionId/turnId are threaded through `base()`.
	let gateResult: { wake: boolean; contextChars: number } | undefined = before?.gateResult
	let scriptOutput: { stdout: string; stderr: string } | undefined = before?.scriptOutput
	// A gate's command may take what it prints (the next item of a queue): once it has run,
	// trying the run again would run it again.
	let gateRan = false
	const base = (): Omit<ScheduleRunResult, 'status' | 'exitCode'> => ({
		v: inConversation ? SCHEDULE_FORMAT_VERSION_CONVERSATION : 1,
		kind: 'schedule-run-result',
		runId: args.runId,
		jobId: args.jobId,
		startedAt,
		...(sessionId ? { sessionId } : {}),
		...(projectSlug ? { projectSlug } : {}),
		...(turnId ? { turnId } : {}),
		...(inConversation ? { inConversation: true as const } : {}),
		...(found.credential ? { credentialSource: found.credential } : {}),
		...(warnings.length > 0 ? { warnings: [...warnings] } : {}),
		...(gateResult ? { gateResult } : {}),
		...(scriptOutput ? { scriptOutput } : {}),
		...calls.tallies(),
	})
	// Once the watchdog has recorded the wall clock, nothing after it rewrites the result.
	let settledByWatchdog = false
	const finish = (
		status: ScheduleRunStatus,
		exitCode: number,
		extra: Partial<ScheduleRunResult> = {},
	): number => {
		if (settledByWatchdog) return 1
		const result: ScheduleRunResult = {
			...base(),
			status,
			exitCode,
			endedAt: now().toISOString(),
			...extra,
		}
		writeRunResult(paths, { ...result, v: runResultVersion(result) })
		log.info('scheduled run finished', {
			'namzu.schedule.job_id': args.jobId,
			'namzu.schedule.run_id': args.runId,
			'namzu.schedule.status': status,
		})
		return exitCode
	}
	const refused = (reason: string, exitCode = 1): number =>
		finish('blocked-config', exitCode, { reason })
	// Nothing of the run has happened yet and the cause may pass: the scheduler tries again.
	const unreachable = (
		reason: string,
		transient: ScheduleTransientFailure,
	): number | Promise<number> =>
		resuming
			? stillWaits(reason)
			: finish('blocked-config', 1, {
					reason,
					...(scriptOutput || gateRan ? {} : { transient }),
				})
	// A run that waited and cannot go on now keeps waiting and says why, unless
	// nobody answered it: then it is stopped, as nothing else would end the wait.
	const stillWaits = async (reason: string): Promise<number> => {
		if (resuming?.answer.kind !== 'unanswered') {
			return finish('awaiting-approval', 0, {
				reason,
				resumeBlocked: reason,
				...(resuming?.run.handoff ? { handoff: resuming.run.handoff } : {}),
			})
		}
		if (turnId) {
			await abandonParkedTurn(resuming.ref, turnId, 'Scheduled run: approval expired').catch(
				() => undefined,
			)
		}
		return finish('approval-expired', 1, {
			reason: `nobody answered in time, and the run could not go on: ${reason}`,
		})
	}
	const blocked = (reason: string, exitCode = 1): number | Promise<number> =>
		resuming ? stillWaits(reason) : refused(reason, exitCode)

	if (args.resume && !resuming)
		return finish('failed', 1, { reason: 'the run to continue is no longer waiting' })
	writeRunResult(paths, { ...base(), status: 'running', exitCode: 0 })

	// ── the job, as claimed ───────────────────────────────────────────────
	let job: ScheduleJob | undefined
	try {
		job = readJob(paths, args.jobId)
	} catch (error) {
		return blocked(error instanceof Error ? error.message : String(error))
	}
	if (!job) return blocked('the job was removed before the run started')
	// An edit between the claim and this read does not cost the occurrence: the
	// run goes ahead under the revision now on disk when that revision is active
	// and still confirmed, and says so in its record. Every other check below
	// is the one an unmoved job passes, so a paused, unconfirmed or invalid new
	// revision still blocks.
	const revisionMoved = job.revision !== args.revision
	// A run a person asked for, and another try, are the task as it was when the scheduler started
	// them: after an edit neither its gate, its script nor its instructions run.
	const claimed = resuming ? undefined : readState(paths, args.jobId).activeRun
	if (
		claimed?.runId === args.runId &&
		(args.trigger === 'manual' || claimed.retry !== undefined) &&
		claimed.digest !== undefined &&
		claimed.digest !== jobSecurityDigest(job)
	)
		return finish('cancelled', 1, {
			reason: 'the task changed before this run started, so nothing was run',
		})
	// A run already started is carried on even when its task has since been switched
	// off or finished, and a person may start such a task by hand; a task waiting to
	// be confirmed again neither carries on nor starts.
	const byHand = resuming !== undefined || args.trigger === 'manual'
	if (job.schedule.kind === 'manual' && !byHand)
		return finish('cancelled', 1, { reason: 'the task now runs only when you run it' })
	if (byHand ? !startableByHand(job) : job.state !== 'active') {
		return blocked(
			revisionMoved
				? `job changed: revision ${job.revision}, the run was claimed for ${args.revision}; the job is ${job.state}`
				: `the job is ${job.state}`,
		)
	}
	if (!confirmationHolds(job)) {
		return blocked(
			revisionMoved
				? `job changed: revision ${job.revision}, the run was claimed for ${args.revision}, and it is not confirmed; run namzu schedule confirm ${job.name}`
				: `job changed outside namzu since it was confirmed; run namzu schedule confirm ${job.name}`,
		)
	}
	// Nothing new starts for a time at or after the end date. An occurrence that came due before
	// it still runs, however late the process is; a run already started is carried on.
	if (!resuming) {
		const due = args.scheduledFor ? new Date(args.scheduledFor) : now()
		if (pastEndDate(job, due))
			return finish('cancelled', 1, { reason: 'the task is past its end date' })
	}
	if (revisionMoved) warnings.push(`ran revision ${job.revision}, claimed at ${args.revision}`)
	const runKind = job.runKind ?? 'agent'
	if (job.workspace !== undefined && job.workspace !== 'none')
		return blocked(`the job has an unknown workspace mode: ${String(job.workspace)}`)
	if (runKind !== 'agent' && runKind !== 'script' && runKind !== 'script+agent') {
		return blocked(`the job has an unknown run kind: ${String(runKind)}`)
	}
	if (runKind !== 'agent' && !job.script) {
		return blocked(`the ${runKind} job has no script recorded`)
	}
	if (job.script?.report !== undefined && (runKind !== 'script' || job.script.report !== 'json-v1'))
		return blocked('the script report mode is not valid for this job')
	const model = job.model
	if (runKind !== 'script' && !model)
		return blocked('an agent job has no model; edit the job and confirm it again')

	// ── the folder, as trusted ────────────────────────────────────────────
	if (job.workspace === 'none') {
		if (runKind !== 'script')
			return blocked('a no-project workspace is only valid for a pure script job')
		let expected: string
		try {
			expected = plannedScratchFolder(paths.home, job.id)
		} catch (error) {
			return blocked(
				`scratch folder cannot be located: ${error instanceof Error ? error.message : String(error)}`,
				77,
			)
		}
		if (job.folder.path !== expected || job.folder.canonical !== expected)
			return blocked('scratch folder differs from the job id and NAMZU_HOME', 77)
	}
	const folder =
		job.workspace === 'none'
			? checkScratchFolder(paths.home, job.id)
			: checkJobFolder(job.folder.path, { namzuHome: paths.home })
	if (!folder.ok) return blocked(folder.reason, 77)
	if (folder.canonical !== job.folder.canonical || job.trust?.canonical !== folder.canonical) {
		return blocked(
			`folder moved or replaced: ${job.folder.path} is now ${folder.canonical}, the job was confirmed for ${job.folder.canonical}`,
			77,
		)
	}
	const readable = folderReadable(folder.canonical)
	if (!readable.ok) return blocked(readable.reason)
	const changed =
		job.workspace === 'none'
			? []
			: projectDigestChanges(job.projectDigest, computeProjectDigest(folder.canonical))
	if (changed.length > 0) {
		return blocked(
			`project config changed since the job was confirmed (${changed.join(', ')}); run namzu schedule confirm ${job.name}`,
		)
	}

	// Nobody is here to approve what is new or changed in the folder: it is left out, and said.
	if (job.workspace !== 'none') {
		const left = waitingEntriesMessage(
			readFolderEntries({
				cwd: folder.canonical,
				env: { ...(deps.env ?? process.env), NAMZU_HOME: paths.home },
			}),
		)
		// A run carried on already holds what its first part said.
		if (left && !warnings.includes(left)) warnings.push(left)
	}

	// ── what the run may do ───────────────────────────────────────────────
	let projectCtx: CommandContext
	let layers: ReturnType<typeof readPermissionLayers>
	try {
		projectCtx =
			job.workspace === 'none' ? ctx : resolveTrustedProjectContext(ctx, folder.canonical)
		// The user config is the scheduler's home's, whatever NAMZU_HOME the
		// environment given to the run names (or leaves unset).
		layers = readPermissionLayers({
			cwd: folder.canonical,
			env: { ...(deps.env ?? process.env), NAMZU_HOME: paths.home },
			...(job.workspace === 'none' ? { includeProject: false } : {}),
		})
	} catch (error) {
		return blocked(
			`config cannot be read: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
	const policy = compileJobPolicy(job.permissions, {
		layers,
		namzuHome: paths.home,
		folder: job.folder,
	})
	if (policy.diagnostics.length > 0) {
		// A rule someone believes is in force and that would be dropped is
		// worse than not running.
		return blocked(`permission rules do not compile: ${policy.diagnostics.join('; ')}`)
	}

	// ── a pure script job: no model, no session, no browser or provider ────
	// Everything above already re-verified the job is active, its
	// confirmation still holds (which now covers the script's own text), its
	// folder is the confirmed one and its project config has not drifted —
	// exactly what an agent run checks before it opens a session. A script
	// job stops here instead of going any further.
	// A job confirmed on one machine can be fired where its interpreter is
	// missing (a moved NAMZU_HOME, a different host): that is refused below,
	// never run under another shell.
	const selectedScriptShell =
		runKind !== 'agent' && job.script ? installedScriptShell(job.script.shell) : undefined
	if (runKind !== 'agent' && job.script && !selectedScriptShell)
		return blocked(scriptShellUnavailableReason(job.script.shell))
	if (runKind !== 'agent' && job.script && selectedScriptShell) {
		// The digest binds the script's own text and the job's OWN rules, but
		// not a config file's `deny` rules — those can gain a new one after
		// confirmation without the digest ever changing. An agent phase would
		// see that new deny on its very next live call; a script has no live
		// calls to see it with, so it is re-verified fresh, every fire, the
		// same way a moved folder or a changed project config already is.
		const scriptPolicy = compileScriptCheckPolicy(job.permissions, {
			layers,
			namzuHome: paths.home,
			folder: job.folder,
		})
		const checked = verifyScheduledScript(job.script.body, job.script.shell, scriptPolicy)
		if (!checked.ok) {
			return blocked(
				`the ${runKind === 'script' ? 'script' : 'wake-gate script'} is no longer allowed: ${checked.reason}; run namzu schedule confirm ${job.name} once it is fixed`,
			)
		}
	}
	if (runKind === 'script') {
		return runScriptJob(
			job,
			folder.canonical,
			paths,
			deps,
			selectedScriptShell as CommandShell,
			finish,
			refused,
		)
	}
	if (!model) return blocked('an agent job has no model; edit the job and confirm it again')

	// Another try is marked in the scheduler's record of this run, which names the run first tried.
	const recorded = readState(paths, job.id).activeRun
	const retrying = recorded?.runId === args.runId && recorded.retry ? recorded : undefined
	// A run queued again because its conversation was taken is still the occurrence it was.
	const occurrence = (recorded?.runId === args.runId ? recorded.retryOf : undefined) ?? args.key

	// The task goes on in the conversation it was made in: this run is a turn there, under the
	// job's own permissions and model, and nothing that conversation had allowed. Whether it can
	// take the turn is asked before anything of the run starts.
	const goesOn = resuming ? undefined : continuedConversation(job)
	const held = async (): Promise<number | undefined> => {
		if (!goesOn) return undefined
		let by = await conversationTaken(paths.home, goesOn)
		// A gate or script that already ran is not run again: this run waits where it is.
		const ran = gateRan || scriptOutput !== undefined
		const until = Date.now() + job.budget.timeoutMs
		while (by && ran && Date.now() < until) {
			await new Promise((resolve) => setTimeout(resolve, 1_000))
			by = await conversationTaken(paths.home, goesOn)
		}
		if (!by) return undefined
		// Queued again, a gate included: after that long its answer is old.
		return finish('cancelled', 1, {
			reason: `its conversation was ${by === 'waiting' ? 'waiting for you' : 'still replying'}, so the run waits for it`,
			transient: 'conversation-busy',
		})
	}
	if (goesOn) {
		inConversation = true
		let problem: string | undefined
		try {
			const there = await openSessions(folder.canonical, { stateRoot: paths.home })
			try {
				problem = await conversationProblem(there, goesOn)
			} finally {
				closeSessions(there)
			}
		} catch (error) {
			problem = `the run’s conversation could not be opened: ${error instanceof Error ? error.message : String(error)}`
		}
		if (problem) return blocked(problem)
		const busy = await held()
		if (busy !== undefined) return busy
	}

	// ── a watch's run: the update it was started for, read from the file the
	// daemon wrote, never from anything the run is handed on its command line. ──
	let watchEvent: string | undefined
	if (job.schedule.kind === 'watch' && !resuming) {
		if (runKind !== 'agent' || !job.watch) return blocked('a watch only applies to an agent job')
		if (args.trigger === 'event') {
			const spec = job.schedule
			const record = readWatchEvent(paths, job.id, occurrence)
			if (!record || record.server !== spec.server || record.uri !== spec.uri) {
				return blocked('the update this run was started for is missing or is for another resource')
			}
			const findings = scanSchedulePrompt(record.payload ?? '')
			if (findings.length > 0) warnings.push(...findings.map((f) => `watched content: ${f}`))
			watchEvent = watchEventNote(record)
		}
	} else if (args.trigger === 'event' && !resuming) {
		return blocked('an update run needs a job that watches a resource')
	}

	// A run carried on is shown the same update again; a missing one does not stop it.
	if (resuming && args.trigger === 'event') {
		const record = readWatchEvent(paths, job.id, occurrence)
		if (record) watchEvent = watchEventNote(record)
	}

	// ── an agent job's gate: a command the operator wrote decides whether the
	// model is called at all. Skipped is not failed: no model call, no failure
	// streak, no failure notice; only a gate that cannot start is counted. ──
	let gateOutput: string | undefined
	// A gate and a wake-gate decided this run already; a run carried on is not asked again.
	if (job.gate && !resuming) {
		const gate = job.gate
		if (runKind !== 'agent') return blocked('a gate only applies to an agent job')
		if (job.permissions.execution !== 'host') {
			return blocked(
				'a gate needs execution on the host; edit the job and confirm it again, or remove the gate',
			)
		}
		const skip = (kind: GateSkipKind, reason: string): number =>
			finish('skipped', 0, { reason, skipKind: kind })
		if (process.platform === 'win32') {
			return skip('start', 'the gate could not start: gates are not supported on native Windows')
		}
		const refusal = gateRefusal(job, layers, paths.home)
		if (refusal) return skip('start', `the gate could not start: ${refusal}`)
		gateRan = true
		const outcome = await runGate(gate, {
			cwd: folder.canonical,
			env: gateEnvironment(deps.env ?? process.env, paths.home),
			...(deps.gateRunner ? { runner: deps.gateRunner } : {}),
		})
		if (!outcome.run) return skip(outcome.kind, outcome.reason)
		// A warning only, as for a wake-gate's context: runtime output is not
		// something anyone confirmed in advance.
		const findings = scanSchedulePrompt(outcome.output)
		if (findings.length > 0) warnings.push(...findings.map((f) => `gate output: ${f}`))
		gateOutput = gateContextText(revealHiddenCharacters(outcome.output))
	}

	// ── script+agent's wake-gate: a cheap script decides whether the
	// (expensive) agent phase is worth running at all ─────────────────────
	let wakeGateContext: string | undefined
	if (runKind === 'script+agent' && !resuming) {
		const script = job.script
		if (!script) return blocked(`${job.name} is a script+agent job with no wake-gate recorded`)
		const gateEnv = { ...(deps.env ?? process.env), NAMZU_HOME: paths.home }
		const gate = await runScript(script.body, script.shell, {
			cwd: folder.canonical,
			env: gateEnv,
			timeoutMs: script.timeoutMs,
			resolvedShell: selectedScriptShell,
		})
		if (gate.shellUnavailable) return blocked(scriptShellUnavailableReason(gate.shellUnavailable))
		if (gate.tooLong) return blocked(POWERSHELL_TOO_LONG)
		if (gate.dialectMismatch) {
			return blocked(
				`the wake-gate script was confirmed for ${gate.dialectMismatch.expected}, but this host now runs commands as ${gate.dialectMismatch.actual}; run namzu schedule confirm ${job.name} to verify it in the shell that will actually run it`,
			)
		}
		scriptOutput = {
			stdout: capOutput(gate.stdout),
			stderr: capOutput(gate.stderr),
		}
		if (gate.timedOut) {
			return finish('check-failed', 1, {
				reason: `the wake-gate script exceeded its ${script.timeoutMs} ms timeout`,
			})
		}
		if (gate.exitCode !== 0) {
			return finish('check-failed', 1, {
				reason: `the wake-gate script exited ${gate.exitCode ?? 'without a code'}`,
			})
		}
		const parsed = parseWakeGateOutput(
			gate.stdout,
			job.wakeGate?.maxContextChars ?? DEFAULT_WAKE_GATE_CONTEXT_CHARS,
		)
		if (!parsed.ok) return finish('check-failed', 1, { reason: parsed.reason })
		gateResult = {
			wake: parsed.result.wake,
			contextChars: parsed.result.context.length,
		}
		if (!parsed.result.wake) return finish('completed', 0, {})
		// A warning only: runtime output is not something anyone confirms in
		// advance, so this never blocks the way the same scan can gate a
		// proposed prompt.
		const findings = scanSchedulePrompt(parsed.result.context)
		if (findings.length > 0) warnings.push(...findings.map((f) => `wake-gate context: ${f}`))
		wakeGateContext = revealHiddenCharacters(parsed.result.context)
	}
	// ── the browser, when the job has one ─────────────────────────────────
	const grant = job.permissions.browser
	let browser: Extract<BrowserPreflight, { ok: true }> | undefined
	if (grant) {
		const checked = await (deps.browserPreflight ?? browserPreflight)(grant, paths.home, {
			env: deps.env ?? process.env,
		})
		if (!checked.ok) return blocked(checked.reason)
		browser = checked
		warnings.push(...checked.warnings)
	}

	// ── the provider, as the service sees it ──────────────────────────────
	const daemonEnv = readDaemonEnv(paths.daemonEnv)
	warnings.push(...daemonEnv.warnings)
	const discoveryEnv = { ...(deps.env ?? process.env), ...daemonEnv.values }
	const agent = deps.agent ?? (await import('../../tui/agent.js'))
	const probe = await agent.probeAgentSession({ env: discoveryEnv })
	const detected = probe.detected.find((d) => d.entry.id === model.provider)
	if (!detected) {
		return unreachable(
			`no credential for ${model.provider} in the scheduler’s environment; run namzu auth login, or put the key in ${paths.daemonEnv}`,
			'sign-in',
		)
	}
	const source = credentialSource(detected.source as { kind: string })
	found.credential = source.text
	if (source.borrowed) warnings.push(BORROWED_CREDENTIAL_WARNING)
	// ── the providers the run's helpers may use beside the job's own: each one
	// read from the same place the main provider's credential was, and no other.
	// A named one with no credential is not a reason to stop the run: a helper
	// that asks for it says so; the rest of the job may not need it. ──
	const namedHelperProviders = (job.childProviders ?? []).filter((id) => id !== model.provider)
	const helperProviders = namedHelperProviders.flatMap((id) => {
		const found = probe.detected.find((d) => d.entry.id === id)
		return found ? [found] : []
	})
	const unsignedHelperProviders = namedHelperProviders.filter(
		(id) => !helperProviders.some((d) => d.entry.id === id),
	)
	for (const extra of helperProviders) {
		if (credentialSource(extra.source as { kind: string }).borrowed) {
			warnings.push(`${extra.entry.id}: ${BORROWED_CREDENTIAL_WARNING}`)
		}
	}
	for (const id of unsignedHelperProviders) {
		warnings.push(
			`helpers may use ${id}, but no credential for it was found in the scheduler’s environment`,
		)
	}
	const prefs: Preferences = {
		version: 3,
		providers: [
			{
				id: model.provider as ProviderId,
				...(model.model ? { model: model.model } : {}),
			},
		],
		subagents: { active: [] },
	}

	const withheld = withheldTools(job.permissions, policy)
	calls = new CallTally(withheld)
	if (before) calls.carry(before)

	// ── what the run waited for, when it is carried on ─────────────────────
	let park: ScheduledPark | undefined
	if (resuming) {
		park = await readScheduledPark(paths.home, job, resuming.run)
		if (!park) return blocked('nothing is recorded as waiting in this run')
		const shown = { ...resuming.run, parkedAt: resuming.answer.parkedAt }
		if (resuming.answer.token && parkToken(park, shown) !== resuming.answer.token) {
			return blocked('what the run was waiting for changed after it was answered')
		}
		turnId = park.turnId
	}

	// ── the conversation ──────────────────────────────────────────────────
	let sessions: Awaited<ReturnType<typeof openSessions>>
	try {
		sessions = await openSessions(folder.canonical, { stateRoot: paths.home })
		if (resuming && sessions.slug !== resuming.ref.projectSlug) {
			closeSessions(sessions)
			return blocked('the run’s conversation belongs to another folder')
		}
		projectSlug = sessions.slug
		if (goesOn) {
			sessionId = goesOn.sessionId
		} else if (!resuming) {
			sessionId = await startConversation(sessions, {
				origin: { protocol: 'cli', kind: 'prompt' } as never,
			})
			// The run's model, kept by its conversation, so opening the run later continues on it.
			writeRunModel(paths, sessionId, {
				provider: model.provider,
				...(model.model ? { model: model.model } : {}),
				...(model.effort ? { effort: String(model.effort) } : {}),
			})
			const when = args.scheduledFor ?? startedAt
			const tz = storedScheduleTimeZone(job.schedule)
			await setTitle(
				sessions,
				asSessionId(sessionId),
				`Scheduled: ${job.name} · ${describeWhen(when, tz)}`,
			)
		}
	} catch (error) {
		const why = `the conversation could not be ${resuming ? 'opened' : 'started'}: ${error instanceof Error ? error.message : String(error)}`
		return resuming ? stillWaits(why) : finish('failed', 1, { reason: why })
	}
	if (!sessionId) return finish('failed', 1, { reason: 'the run has no conversation' })
	const conversation = asSessionId(sessionId)
	writeRunResult(paths, { ...base(), status: 'running', exitCode: 0 })

	const config = projectCtx.config
	// The files as they are now, for what a person takes back while the run is going.
	const reloadConfig = () =>
		loadConfig({
			...commandConfigOptions(projectCtx),
			...(job.workspace === 'none' ? {} : { cwd: folder.canonical }),
			env: { ...(deps.env ?? process.env), NAMZU_HOME: paths.home },
		})
	const saveGraceMs = saveGraceFor(job.budget)
	const session = await agent.createAgentSession(prefs, [detected, ...helperProviders], {
		cwd: folder.canonical,
		// Which providers a helper may ask for, so a helper that asks for another one
		// is refused in a sentence that says why, never moved onto the job's own model.
		helperProviders: {
			jobName: job.name,
			named: namedHelperProviders,
			unsigned: unsignedHelperProviders,
			credentialFile: paths.daemonEnv,
		},
		// One turn, then the session closes: a monitor would be killed unreported.
		monitorTool: false,
		// Also where a resumed turn is handed a function that declines what nobody answered.
		nobodyToAsk: true,
		stateRoot: paths.home,
		conversationSessions: sessions,
		scope: {
			sessionId: conversation,
			topicId: sessions.topicId,
			projectId: sessions.projectId,
			tenantId: sessions.tenantId,
		},
		// `schedule_self` is the run's own door to its own job (a note, a pause, a proposal). It is
		// allowed after every rule above, so a job rule or a config deny that names it still wins.
		rules: HOSTS.scheduled.mountsScheduleSelfTool
			? [...policy.rules, { type: 'allow_by_name', toolNames: [SCHEDULE_SELF_TOOL_NAME] }]
			: policy.rules,
		ownPermissionSet: true,
		permissionMode: policy.mode,
		withheldTools: withheld,
		...(HOSTS.scheduled.mountsScheduleSelfTool
			? {
					extraTools: buildScheduleSelfTool(
						createScheduleSelfHost({ paths, jobId: job.id, runId: args.runId, config, now }),
					),
				}
			: {}),
		// Teammates, when the person turned them on and the job's permission set lets the run start and
		// wait for them. Their asks are decided by that same set, never by a person.
		teams: unattendedTeams({
			config: () => config.teams,
			env: () => discoveryEnv,
			withheld,
			who: `The job "${job.name}"`,
			howToAllow: `Allow them by name in the job's permissions (namzu schedule edit ${job.name}) to use teammates.`,
		}),
		// Every key the saved configuration sets (the person's hooks included), less the ones
		// `SCHEDULED_EXCLUSIONS` names with a reason: the job's own grant and budget decide those.
		...oneTurnSessionOptions(config, { cwd: folder.canonical }, SCHEDULED_EXCLUSIONS),
		// Computer use when the person turned it on. Nobody is here: whatever needs a person is
		// refused at once, and the job's own tool policy (`withheldTools`, rules, mode) still applies.
		...followRevocations(capabilityOptionsFromConfig(config, HOSTS.scheduled), reloadConfig),
		...(policy.network && config.web ? { web: config.web } : {}),
		sandbox:
			job.permissions.execution === 'sandbox'
				? { ...(config.sandbox ?? {}), enabled: true }
				: { enabled: false },
		...(job.permissions.additionalDirectories
			? { additionalDirectories: [...job.permissions.additionalDirectories] }
			: {}),
		...(grant && browser
			? {
					browser: {
						profile: grant.profile,
						engine: browser.engine,
						headless: grant.headed ? ('never' as const) : ('always' as const),
						// The host checks every landing against the same sites the
						// gate was given: the grant, what a config file denies, and
						// nothing else.
						sites: {
							...grant.sites,
							...Object.fromEntries(
								layers.flatMap((layer) => layer.browserDenies ?? []).map((site) => [site, 'deny']),
							),
							'*': 'deny',
						},
						home: paths.home,
						mode: 'unattended' as const,
					},
				}
			: {}),
		// The turn stops this much before the job's time limit; helpers still running then are
		// told to save and get the difference before they are cancelled, so the whole run, grace
		// included, ends inside the job's `timeoutMs`.
		...(saveGraceMs > 0 ? { saveGraceMs } : {}),
		limits: {
			maxIterations: job.budget.maxIterations,
			tokenBudget: job.budget.tokenBudget,
			timeoutMs: job.budget.timeoutMs - saveGraceMs,
		},
	})
	// A run whose job allows it opens a restricted endpoint, so its owner can say something to it while it
	// works. Failing to open it never stops the run: it simply reads no messages. The job's confirmation
	// must still hold for the setting, so a file edited by hand never turns it on.
	let steering: RunEndpoint | undefined
	const steeringMode = job.steering
	if (
		!resuming &&
		steeringMode !== undefined &&
		steeringMode !== 'off' &&
		(deps.env ?? process.env).NAMZU_SCHEDULE_STEERING !== 'off' &&
		confirmationHolds(job)
	) {
		try {
			steering = await openRunEndpoint({
				home: paths.home,
				cwd: folder.canonical,
				version: CLI_VERSION,
				...(deps.env ? { env: deps.env } : {}),
				paths,
				jobId: job.id,
				jobName: job.name,
				runId: args.runId,
				sessionId,
				steering: steeringMode,
				now,
				...(deps.steering ?? {}),
			})
		} catch (error) {
			log.warn('scheduled run opened no inbox', {
				'namzu.schedule.run_id': args.runId,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
		}
	}
	const closeAll = async (): Promise<void> => {
		// From here on a message is a note for the next run; it is told so.
		steering?.finishing()
		await session.close().catch(() => undefined)
		await steering?.close().catch(() => undefined)
		closeSessions(sessions)
	}
	if (!session.hasProvider) {
		await closeAll()
		return unreachable(session.errorHint ?? 'the provider could not be started', 'provider')
	}
	if (session.mcpFailed.length > 0) {
		await closeAll()
		return unreachable(
			`tool servers unavailable: ${session.mcpFailed.map((f) => `${f.name} (${f.reason})`).join(', ')}`,
			'tool-server',
		)
	}

	// ── the turn ──────────────────────────────────────────────────────────
	// A turn in the person's conversation starts from what it holds. A reply running there is never
	// cut into.
	let prior: Message[] = []
	if (goesOn) {
		try {
			const busy = await held()
			if (busy !== undefined) {
				await closeAll()
				return busy
			}
			prior = await loadResumableConversation(sessions, conversation)
		} catch (error) {
			await closeAll()
			return finish('failed', 1, {
				reason: `its conversation could not be read: ${error instanceof Error ? error.message : String(error)}`,
			})
		}
	}
	// In a person's conversation a run that gives up closes its own turn: left open it would hold
	// the conversation, and going on from there would run under the conversation's permissions.
	const closeOwnTurn = async (): Promise<void> => {
		if (!inConversation || !sessionId || !projectSlug || !turnId) return
		await abandonParkedTurn(
			{ home: paths.home, projectSlug, sessionId },
			turnId,
			'Scheduled run: it could not go on',
		).catch(() => undefined)
	}
	const abort = new AbortController()
	const exit = deps.exit ?? ((code: number) => process.exit(code))
	const watchdog = setTimeout(
		() => {
			abort.abort(hardStopReason())
			void (async () => {
				finish('timed-out', 1, {
					reason: `the run exceeded its ${job.budget.timeoutMs} ms wall clock`,
				})
				settledByWatchdog = true
				await releaseHeldSessionLeases().catch(() => undefined)
				// Stop what the turn started (teammates, background agents, their commands) before the
				// process goes: the hard stop skips the save grace, so this is quick; a close that still
				// hangs does not hold the exit past WATCHDOG_CLOSE_MS.
				let closeTimer: ReturnType<typeof setTimeout> | undefined
				await Promise.race([
					closeAll(),
					new Promise<void>((resolve) => {
						closeTimer = setTimeout(resolve, WATCHDOG_CLOSE_MS)
						;(closeTimer as { unref?: () => void }).unref?.()
					}),
				])
				if (closeTimer !== undefined) clearTimeout(closeTimer)
				await renewalsSaved()
				exit(1)
			})()
		},
		job.budget.timeoutMs + (deps.graceMs ?? WATCHDOG_GRACE_MS),
	)
	watchdog.unref()

	let text = ''
	let shownPiece: string | undefined
	let parted = false
	let totalTokens: number | undefined
	let costUsd: number | undefined
	let paused: Extract<AgentEvent, { kind: 'paused' }> | null = null
	let failed: string | null = null
	// Why the turn failed or paused, and whether any tool was called: a turn that did nothing
	// and failed for a passing reason is tried again.
	let cause: ScheduleTransientFailure | undefined
	let toolCalled = false
	let notes: ReturnType<typeof takeNotes> = []
	// Asked once, as the run's failure is recorded: a run that did nothing gives back the notes it
	// took, so the next try reads them.
	const transient = (): { readonly transient?: ScheduleTransientFailure } => {
		if (!cause || toolCalled || resuming || scriptOutput || gateRan) return {}
		try {
			restoreNotes(paths, job.id, notes)
		} catch (error) {
			log.warn('notes of a run that did nothing could not be put back', {
				'namzu.schedule.run_id': args.runId,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
		}
		return { transient: cause }
	}
	let stopReason: string | undefined
	let handedBack: HandBack | undefined
	// The notes a person left for this run, read now and consumed unless sticky. They are
	// quoted data beside the confirmed prompt, never part of it or of its digest; a failure to
	// read them never stops the run.
	let notesText: string | undefined
	try {
		// Notes are for the next run that starts; a run carried on does not use them up.
		notes = resuming ? [] : takeNotes(paths, job.id)
		notesText = notesBlock(notes)
		for (const note of notes) {
			const findings = scanSchedulePrompt(note.text)
			if (findings.length > 0) warnings.push(...findings.map((f) => `note ${note.id}: ${f}`))
			appendHistory(paths, job.id, {
				v: 1,
				kind: 'job',
				at: now().toISOString(),
				action: 'note-used',
				by: 'scheduler',
				detail: `note ${note.id} (left from ${note.surface}) read by run ${args.runId}${note.sticky ? ', kept' : ''}`,
			})
		}
	} catch (error) {
		warnings.push(
			`notes for this run could not be read: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
	const consume = async (stream: AsyncIterable<AgentEvent>): Promise<void> => {
		paused = null
		failed = null
		cause = undefined
		for await (const event of stream) {
			switch (event.kind) {
				case 'delta': {
					const piece = replyPiece(event)
					if (piece !== shownPiece) parted = true
					shownPiece = piece
					if (parted && event.text.trim()) {
						text = joinText(text, event.text)
						parted = false
					} else text += event.text
					break
				}
				case 'usage':
					totalTokens = event.totalTokens
					costUsd = (event.cost as { totalCost?: number } | undefined)?.totalCost
					break
				case 'paused':
					paused = event
					turnId = event.turnId
					failed = describeTurnInterruption(event)
					cause = passingCause(event)
					break
				case 'error':
					failed = describeTurnInterruption(event)
					cause = passingCause(event)
					break
				case 'done':
					if (event.text !== undefined) text = event.text
					stopReason = event.stopReason
					if (event.handedBack) handedBack = event.handedBack
					if (event.turnId) turnId = event.turnId
					break
				case 'tool-start':
					toolCalled = true
					log.info('scheduled run tool call', {
						'namzu.schedule.run_id': args.runId,
						'namzu.tool.name': event.toolName,
					})
					break
				case 'tool-end':
					toolCalled = true
					calls.observe(event)
					break
			}
		}
	}
	// Who answers what the turn asks from here on. A run nobody answered declines
	// every later batch too; any other holds them for a person again.
	const reviews: Pick<ResumePausedParams, 'onPermission' | 'reviewHold'> =
		resuming?.answer.kind === 'unanswered'
			? {
					onPermission: async () => ({ kind: 'reject', feedback: UNANSWERED_FEEDBACK }),
				}
			: { reviewHold: { reason: HOLD_REASON } }
	const zone = storedScheduleTimeZone(job.schedule) ?? hostTimeZone()
	const note = unattendedNote(job.name, {
		browser: grant !== undefined,
		now: now(),
		tz: zone,
		trigger: args.trigger,
		...(args.scheduledFor ? { scheduledFor: args.scheduledFor } : {}),
		startedAt,
		...(retrying ? { retry: true } : {}),
		...(wakeGateContext !== undefined ? { wakeGateContext } : {}),
		...(gateOutput !== undefined ? { gateOutput } : {}),
		...(watchEvent !== undefined ? { watchEvent } : {}),
		...(notesText !== undefined ? { notes: notesText } : {}),
	})
	// What every reply of this run is given, the first and one that goes on from it.
	const runOptions = {
		signal: abort.signal,
		permissionMode: policy.mode,
		...(steering ? { inboundMessages: () => steering.drain() } : {}),
		...(model.effort ? { effort: model.effort as never } : {}),
		// The user's `hypermode` key reaches a scheduled run: a run that
		// cannot start a workflow is told to delegate to agents instead.
		...(config.hypermode === true && config.workflow?.enabled !== false ? { hypermode: true } : {}),
	}
	const first = (): AsyncIterable<AgentEvent> => {
		if (!resuming || !park) {
			// Named before it starts, so a run that dies can be told from a reply of the person's.
			const reserved = goesOn ? generateTurnId() : undefined
			const said: Message = { role: 'user', content: job.prompt, timestamp: Date.now() }
			return session.send([...prior, said], {
				...runOptions,
				reviewHold: { reason: HOLD_REASON },
				systemNote: note,
				...(reserved
					? {
							turnId: reserved,
							onTurnRecord: (recorded: boolean) => {
								if (!recorded) return
								turnId = reserved
								writeRunResult(paths, { ...base(), status: 'running', exitCode: 0 })
							},
						}
					: {}),
			})
		}
		// `feedback` is the person's own words with a decline; the model is told they are theirs.
		const { kind, feedback } = resuming.answer
		return session.resumePaused({
			...runOptions,
			turnId: park.turnId,
			...(park.checkpointId ? { checkpointId: park.checkpointId } : {}),
			model: park.model as NonNullable<ResumePausedParams['model']>,
			...reviews,
			...(park.handoff
				? {}
				: {
						pendingDecision:
							kind === 'approve'
								? { action: 'approve_tools' as const }
								: kind === 'unanswered'
									? { action: 'reject_tools' as const, feedback: UNANSWERED_FEEDBACK }
									: {
											action: 'reject_tools' as const,
											feedback: feedback
												? `The user declined this and said: ${feedback}`
												: DECLINED_TOOL_CALL_FEEDBACK,
											// A person's no, and recorded as theirs, not as a rule's.
											declined: feedback ? { note: feedback } : {},
										},
					}),
			systemNote: park.handoff
				? `${note}\n${handoffContinuationNote(park.handoff.reason, now(), zone)}`
				: note,
		})
	}
	try {
		await consume(first())
		// A provider pause is waited out inside the job's budget, from the
		// checkpoint, as `exec --wait-for-provider` does.
		let waits = 0
		let waitedMs = 0
		for (;;) {
			const current = paused as Extract<AgentEvent, { kind: 'paused' }> | null
			if (!current || !(current.providerError || current.failure)) break
			if (current.providerError?.replayRisk === 'hosted_tool') {
				await closeAll()
				await closeOwnTurn()
				clearTimeout(watchdog)
				return finish('failed', 75, {
					reason: `${failed ?? 'the provider paused the turn'}; ${NOT_ASKED_AGAIN}`,
				})
			}
			const asked = retryAfterMs(current)
			const decision = pauseWait({
				waited: waits,
				...(asked !== undefined ? { retryAfterMs: asked } : {}),
				waitedMs,
				budgetMs: job.budget.waitForProviderMs,
			})
			if (decision.kind === 'stop') {
				await closeAll()
				await closeOwnTurn()
				clearTimeout(watchdog)
				return finish('failed', 75, {
					reason: `${failed ?? 'the provider paused the turn'}; not resumed: ${decision.reason}`,
					...(asked !== undefined ? { retryAfterMs: asked } : {}),
					...transient(),
				})
			}
			waits++
			await new Promise((resolve) => setTimeout(resolve, decision.delayMs))
			waitedMs += decision.delayMs
			// A server turned off or removed during the wait is not used by what is resumed.
			try {
				closeToolServersTurnedOff(session, reloadConfig().mcpServers)
			} catch {
				// Settings that cannot be read just now leave the run as it is.
			}
			await consume(
				session.resumePaused({
					...runOptions,
					turnId: current.turnId,
					checkpointId: current.checkpointId,
					systemNote: note,
					...reviews,
					...(park ? { model: park.model as NonNullable<ResumePausedParams['model']> } : {}),
				}),
			)
		}
	} finally {
		clearTimeout(watchdog)
	}
	await closeAll()

	const usage = {
		...(totalTokens !== undefined ? { totalTokens } : {}),
		...(costUsd !== undefined ? { costUsd } : {}),
	}
	const withUsage = Object.keys(usage).length > 0 ? { usage } : {}
	const summary = summaryOf(text)
	const parked = paused as Extract<AgentEvent, { kind: 'paused' }> | null
	if (parked) {
		// A tool that asked for a person parks the run the same way a held
		// batch does: the operator continues it from the TUI. The reason is
		// what they have to do, so it is recorded as the reason.
		const handoff = parked.handoff ? sanitizeLine(handoffReason(parked.handoff), 300) : ''
		return finish('awaiting-approval', 0, {
			reason: handoff || parked.reason,
			...(handoff ? { handoff: { reason: handoff } } : {}),
			...(summary ? { summary } : {}),
			...withUsage,
		})
	}
	// An answer that never reached the turn leaves it waiting as it was.
	if (failed && resuming && park) {
		const open = await readScheduledPark(paths.home, job, resuming.run)
		if (open && open.turnId === park.turnId && open.checkpointId === park.checkpointId)
			return stillWaits(failed)
	}
	// Another reply took the conversation between the last look and the turn's start.
	if (failed && goesOn && !turnId) {
		const busy = await held()
		if (busy !== undefined) {
			// Nothing of the run happened: the notes it took are there for the next look.
			try {
				restoreNotes(paths, job.id, notes)
			} catch {
				// Kept in the job's history either way.
			}
			return busy
		}
	}
	await closeOwnTurn()
	if (failed)
		return finish('failed', 1, {
			reason: failed,
			...transient(),
			...(summary ? { summary } : {}),
			...withUsage,
		})
	if (stopReason === 'timeout') {
		return finish('timed-out', 1, {
			reason: `the turn reached its ${job.budget.timeoutMs} ms time limit`,
			...(summary ? { summary } : {}),
			...withUsage,
		})
	}
	if (stopReason && stopReason !== 'end_turn') {
		return finish('failed', 1, {
			reason: `the turn did not finish normally: ${stopReason}`,
			...(summary ? { summary } : {}),
			...withUsage,
		})
	}
	if (handedBack) {
		// The model said it cannot do this as specified. That is the run's result,
		// recorded as needing a person and surfaced as a failure is.
		// The model's words are made printable before they are stored.
		const said = {
			kind: handedBack.kind,
			blocker: sanitizeLine(handedBack.blocker, 800),
			tried: sanitizeLine(handedBack.tried, 800),
			needed: sanitizeLine(handedBack.needed, 800),
		}
		return finish('needs-a-person', 1, {
			reason: sanitizeLine(handBackReason(said), 400),
			handedBack: said,
			...(summary ? { summary } : {}),
			...withUsage,
		})
	}
	return finish('completed', 0, {
		...(resuming?.answer.kind === 'unanswered' && !park?.handoff
			? { reason: UNANSWERED_REASON }
			: {}),
		...(summary ? { summary } : {}),
		...withUsage,
	})
}

/**
 * Run a pure `script` job's body on the host and map the outcome to a
 * status: `completed` (exit 0), `failed` (non-zero exit), `timed-out` (the
 * script's own `timeoutMs`, a separate clock from `budget.timeoutMs`).
 * `blocked-config` only for what stops the script before it could even
 * start — here, the host's shell no longer matching the dialect the script
 * was verified in. Never `awaiting-approval`/`approval-expired`/
 * `interrupted` in the tool-parking sense: nothing about a script can park.
 */
async function runScriptJob(
	job: ScheduleJob,
	cwd: string,
	paths: SchedulePaths,
	deps: FireDependencies,
	selectedShell: CommandShell,
	finish: (
		status: ScheduleRunStatus,
		exitCode: number,
		extra?: Partial<ScheduleRunResult>,
	) => number,
	blocked: (reason: string, exitCode?: number) => number,
): Promise<number> {
	const script = job.script
	if (!script) return blocked(`${job.name} is a script job with no script recorded`)
	const env: NodeJS.ProcessEnv = { ...(deps.env ?? process.env), NAMZU_HOME: paths.home }
	let scriptStateRevision: number | undefined
	if (script.report === 'json-v1') {
		try {
			const snapshot = readScriptState(paths, job.id)
			env.NAMZU_SCHEDULE_STATE = snapshot.state
			env.NAMZU_SCHEDULE_STATE_REVISION = String(snapshot.revision)
			scriptStateRevision = snapshot.revision
		} catch (error) {
			return blocked(
				`script state cannot be read: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}
	const result = await runScript(script.body, script.shell, {
		cwd,
		env,
		timeoutMs: script.timeoutMs,
		resolvedShell: selectedShell,
	})
	if (result.shellUnavailable) return blocked(scriptShellUnavailableReason(result.shellUnavailable))
	if (result.tooLong) return blocked(POWERSHELL_TOO_LONG)
	if (result.dialectMismatch) {
		return blocked(
			`the script was confirmed for ${result.dialectMismatch.expected}, but this host now runs commands as ${result.dialectMismatch.actual}; run namzu schedule confirm ${job.name} to verify it in the shell that will actually run it`,
		)
	}
	const scriptOutput = {
		stdout: capOutput(result.stdout),
		stderr: capOutput(result.stderr),
	}
	if (result.timedOut) {
		return finish('timed-out', 1, {
			reason: `the script exceeded its ${script.timeoutMs} ms timeout`,
			scriptOutput,
		})
	}
	if (result.exitCode === 0) {
		if (script.report === 'json-v1') {
			const parsed = parseScriptReport(result.stdout)
			if (!parsed.ok) return finish('check-failed', 1, { reason: parsed.reason, scriptOutput })
			return finish('completed', 0, {
				scriptOutput,
				scriptReport: parsed.result,
				scriptStateRevision,
				...(parsed.result.state === 'changed' ? { summary: parsed.result.summary } : {}),
			})
		}
		return finish('completed', 0, { scriptOutput })
	}
	return finish('failed', result.exitCode ?? 1, {
		reason: `the script exited ${result.exitCode ?? 'without a code'}`,
		scriptOutput,
	})
}

/**
 * What a parked run tells the operator it needs: the tool's reason, and for
 * the browser the command that signs in again. "http://… is showing a
 * sign-in page" alone, in a notification and `schedule list`, left what to
 * do unsaid.
 */
export function handoffReason(handoff: {
	readonly reason: string
	readonly detail?: Readonly<Record<string, string>>
}): string {
	const login = handoff.detail?.tool === 'browser' ? handoff.detail.loginCommand : undefined
	return login ? `${handoff.reason}; sign in again with ${login}` : handoff.reason
}

function describeWhen(iso: string, tz: string | undefined): string {
	try {
		return new Intl.DateTimeFormat('en-GB', {
			dateStyle: 'medium',
			timeStyle: 'short',
			...(tz ? { timeZone: tz } : {}),
		}).format(new Date(iso))
	} catch {
		return iso
	}
}

/** A one-line description for logs and notifications; never the prompt. */
export function describeJob(job: ScheduleJob): string {
	return `${job.name} (${describeSchedule(job.schedule, job.schedule.kind === 'cron' ? { tz: job.schedule.tz } : {})}) on ${hostname()}`
}
