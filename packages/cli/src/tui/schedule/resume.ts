/**
 * `/resume` of a scheduled run parked on a decision, or on a tool's request
 * for a person.
 *
 * The parked batch is put to the operator with the ordinary permission
 * screen. Their answer is applied to exactly that batch (`pendingDecision`,
 * the model is not asked again); calls later in the turn are asked of them
 * live; and the resumed turn is gated by the JOB's rules, recompiled now
 * from the job, not by the folder config the TUI session was built with. The
 * operator's own mode can only make it stricter.
 *
 * The resumed turn runs on the job's provider and model, not the session's.
 *
 * What the rules cannot carry, the TUI session must already match: the
 * resumed turn runs in THIS session's sandbox (or none), working directory
 * and extra roots, so a session whose execution or roots differ from the
 * job's is refused with the command that opens a matching one. And the
 * screen offers no "allow all": a scheduled run has no session-wide approval.
 *
 * A run a tool paused for a person (`ToolResult.handoff`) has no batch to
 * approve. The operator is shown what the tool asked for and chooses to
 * continue it — the next step is a model call, under the job's rules — or to
 * abandon it.
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { DECLINED_TOOL_CALL_FEEDBACK, type HITLResumeDecision, hostTimeZone } from '@namzu/sdk'
import { readPermissionLayers } from '../../config/load.js'
import type { PermissionMode } from '../../permissions/mode.js'
import { jobLayers, laterOffer, saveAllowed } from '../../schedule/allow-later.js'
import { currentTimeLine } from '../../schedule/fire/unattended-note.js'
import {
	type ScheduledHandoff,
	type ScheduledPark,
	findScheduledPark,
	jobBrowserSites,
} from '../../schedule/park.js'
import { schedulePaths } from '../../schedule/paths.js'
import { allowsCommands, compileJobPolicy } from '../../schedule/policy.js'
import { resumeCommand } from '../../schedule/resume-command.js'
import { readJob } from '../../schedule/store/jobs.js'
import { storedScheduleTimeZone } from '../../schedule/time-zone.js'
import type { ScheduleJob } from '../../schedule/types.js'
import type { PermissionFn, QuestionFn, ResumePausedParams, ScreenPermissionFn } from '../agent.js'
import { terminalDisplayText } from '../terminal-display.js'
import { handoffContinuationNote } from '../turn-interruption.js'

export { type ScheduledHandoff, type ScheduledPark, findScheduledPark }

const STRICTER: readonly PermissionMode[] = ['plan', 'strict']

/** What the TUI session a scheduled turn would resume in actually runs with. */
export interface ResumeEnvironment {
	readonly cwd: string
	/** The session's extra roots (`--add-dir`, `/add dir`). */
	readonly roots: readonly string[]
	/** Whether the session's commands run in a sandbox. */
	readonly sandboxed: boolean
	/**
	 * The providers this session has a credential for, by id; the resumed
	 * turn runs on the job's. Absent: not checked here (the turn still fails
	 * without one, after the question).
	 */
	readonly providers?: readonly string[]
	/**
	 * Whether this session has the browser tools. Absent: not checked. A job
	 * with a browser grant cannot continue in a session without them.
	 */
	readonly browser?: boolean
}

function canonical(path: string): string {
	try {
		return realpathSync(path)
	} catch {
		return resolve(path)
	}
}

/**
 * How `environment` differs from what the job's runs get, one phrase each;
 * empty when a resumed turn would run exactly as the job's own run did.
 */
export function scheduledResumeMismatch(
	job: ScheduleJob,
	environment: ResumeEnvironment,
): string[] {
	const reasons: string[] = []
	const wantsSandbox = job.permissions.execution === 'sandbox'
	// Where commands run matters only to a job that can run one: a browser
	// job with bash denied continues the same in either session.
	if (allowsCommands(job.permissions) && environment.sandboxed !== wantsSandbox) {
		reasons.push(
			wantsSandbox
				? 'the job runs commands in a sandbox and this conversation runs them on this computer'
				: 'the job runs commands on this computer and this conversation runs them in a sandbox',
		)
	}
	if (canonical(environment.cwd) !== job.folder.canonical) {
		reasons.push(`this conversation’s folder is not the job’s (${job.folder.canonical})`)
	}
	const jobRoots = new Set((job.permissions.additionalDirectories ?? []).map(canonical))
	const sessionRoots = new Set(environment.roots.map(canonical))
	const extra = [...sessionRoots].filter((root) => !jobRoots.has(root))
	const missing = [...jobRoots].filter((root) => !sessionRoots.has(root))
	if (extra.length > 0) reasons.push(`this conversation also reaches ${extra.join(', ')}`)
	if (missing.length > 0) reasons.push(`this conversation does not reach ${missing.join(', ')}`)
	if (job.permissions.browser && environment.browser === false) {
		reasons.push(
			'the job drives the browser and this conversation has none (check `browser.enabled` and `namzu doctor`)',
		)
	}
	if (job.runKind !== 'script' && !job.model) {
		reasons.push('the job has no model; edit and confirm it again')
	} else if (
		job.model &&
		environment.providers &&
		!environment.providers.includes(job.model.provider)
	) {
		reasons.push(
			`the job runs on ${job.model.provider}${job.model.model ? `/${job.model.model}` : ''} and this conversation has no credential for ${job.model.provider} (sign in with \`namzu auth login\`, or set its API key)`,
		)
	}
	return reasons
}

function describeModel(model: ScheduledPark['model']): string {
	return model.model ? `${model.provider}/${model.model}` : model.provider
}

/**
 * The operator's permission screen for a scheduled turn: one prompt at a
 * time, each for its own batch only.
 *
 * Batch-only because a scheduled run has no session-wide approval, so the
 * screen offers no "allow all" (and an "approve-all" that reached here
 * anyway is answered as "yes" for the batch on screen). One at a time
 * because the screen answers every prompt it has queued with an "allow all"
 * given to another; a scheduled turn's later batches would be approved
 * without ever being shown.
 */
function scheduledPermission(ask: ScreenPermissionFn): PermissionFn {
	let queue: Promise<unknown> = Promise.resolve()
	return (request) => {
		const answer = queue.then(() => ask({ ...request, batchOnly: true }))
		queue = answer.catch(() => undefined)
		return answer.then((decision) =>
			decision.kind === 'approve-all' ? { kind: 'approve' as const } : decision,
		)
	}
}

/** What `resumePaused` needs to continue a parked scheduled turn. */
export type ScheduledResumeParams = Pick<
	ResumePausedParams,
	'pendingDecision' | 'onPermission' | 'rules' | 'permissionMode' | 'model' | 'systemNote'
> & {
	/**
	 * For a job with a browser grant: the profile and sites the session's
	 * browser must run under while the turn continues (`BrowserControl.runAs`),
	 * so the host holds it to the job's sites as the gate does.
	 */
	readonly browser?: {
		readonly profile: string
		readonly sites: Readonly<Record<string, 'deny' | 'read' | 'ask' | 'act'>>
	}
}

/**
 * The operator's answer to a parked scheduled run: continue it with these
 * parameters, abandon its turn (with the reason to record), or leave it
 * waiting.
 */
export type ScheduledResume =
	| ScheduledResumeParams
	| { readonly abandon: string }
	| { readonly leave: true }

const CONTINUE = 'continue'
const ABANDON = 'abandon'

/**
 * A run a tool paused for a person: say what the tool asked for, then put
 * Continue / Abandon on the choice screen. Esc, or no choice screen, leaves
 * the run waiting.
 */
export async function chooseHandoffContinuation(
	park: Pick<ScheduledPark, 'job' | 'runId' | 'model' | 'handoff'>,
	choose: QuestionFn | undefined,
	say: (text: string) => void,
): Promise<'continue' | 'abandon' | 'leave'> {
	const handoff = park.handoff
	if (!handoff) return 'leave'
	// Read back from the log, so shown as data: one line each.
	const safe = (text: string) => terminalDisplayText(text).replace(/\s+/g, ' ').trim()
	// The browser's details in words; anything else a tool sent, as it sent it.
	const facts = handoff.detail ?? {}
	const known = new Set(['tool', 'cause', 'origin', 'profile', 'loginCommand'])
	const where = [
		facts.origin ? `site ${safe(facts.origin)}` : '',
		facts.profile ? `browser profile ${safe(facts.profile)}` : '',
	].filter(Boolean)
	const detail = [
		...(where.length > 0 ? [`\n  ${where.join(' · ')}`] : []),
		...(facts.loginCommand
			? [`\n  If you have not signed in again yet: ${safe(facts.loginCommand)}`]
			: []),
		...Object.entries(facts)
			.filter(([key]) => !known.has(key))
			.map(([key, value]) => `\n  ${safe(key)}: ${safe(value)}`),
	].join('')
	say(
		`The scheduled job ${park.job.name} stopped because it needs you: ${safe(handoff.reason)}${detail}\nContinue once that is done: the work goes on under the job’s rules and on its model (${describeModel(park.model)}).`,
	)
	if (!choose) return 'leave'
	const choice = await choose({
		questionId: `schedule-handoff:${park.runId}`,
		header: park.job.name,
		question: 'Continue the scheduled run?',
		options: [
			{
				id: CONTINUE,
				label: 'Continue',
				description: 'It is done; carry on from here',
			},
			{
				id: ABANDON,
				label: 'Abandon',
				description: 'Stop this run; the job stays scheduled',
			},
		],
		multiSelect: false,
		allowFreeText: false,
	})
	if (choice.kind !== 'answer') return 'leave'
	if (choice.selectedOptionIds.includes(CONTINUE)) return 'continue'
	if (choice.selectedOptionIds.includes(ABANDON)) return 'abandon'
	return 'leave'
}

/**
 * Ask the operator about the parked batch — or, for a handoff park, whether
 * to continue — and return what `resumePaused` needs, or `undefined` when
 * this session is not a parked scheduled run.
 */
export async function prepareScheduledResume(input: {
	readonly home: string
	readonly sessionId: string
	readonly operatorMode: PermissionMode
	readonly environment: ResumeEnvironment
	readonly ask: ScreenPermissionFn
	/** The choice screen, for a handoff park's Continue / Abandon. */
	readonly choose?: QuestionFn
	readonly say: (text: string) => void
}): Promise<ScheduledResume | undefined> {
	const park = await findScheduledPark(input.home, input.sessionId)
	if (!park) return undefined
	const mismatch = scheduledResumeMismatch(park.job, input.environment)
	if (mismatch.length > 0) {
		const execution =
			park.job.permissions.execution === 'sandbox'
				? ' with `sandbox.enabled: true` in your config'
				: ' with the sandbox off (`sandbox.enabled: false`)'
		throw new Error(
			`the scheduled job ${park.job.name} ${park.handoff ? 'is waiting for you' : 'is waiting for approval'}, but its work must continue as the job runs: ${mismatch.join('; ')}. ${park.handoff ? 'Continue' : 'Answer'} it from a session that matches: ${resumeCommand(park.job, input.sessionId)}${mismatch.some((reason) => reason.includes('sandbox')) ? execution : ''}.`,
		)
	}
	const ask = scheduledPermission(input.ask)
	const layers = readPermissionLayers({ cwd: park.job.folder.canonical })
	const policy = compileJobPolicy(park.job.permissions, {
		layers,
		namzuHome: input.home,
		folder: park.job.folder,
	})
	const grant = park.job.permissions.browser
	const zone = storedScheduleTimeZone(park.job.schedule) ?? hostTimeZone()
	const resumeWith = (pendingDecision?: HITLResumeDecision): ScheduledResumeParams => ({
		...(pendingDecision ? { pendingDecision } : {}),
		// The run may have waited days for its answer: the time its note gave is old.
		systemNote: currentTimeLine(new Date(), zone),
		onPermission: ask,
		rules: policy.rules,
		permissionMode: STRICTER.includes(input.operatorMode) ? input.operatorMode : policy.mode,
		model: park.model,
		...(grant
			? {
					browser: { profile: grant.profile, sites: jobBrowserSites(grant, layers) },
				}
			: {}),
	})
	if (park.handoff) {
		const choice = await chooseHandoffContinuation(park, input.choose, input.say)
		if (choice === 'continue') {
			return {
				...resumeWith(),
				systemNote: handoffContinuationNote(park.handoff.reason, new Date(), zone),
			}
		}
		if (choice === 'abandon')
			return {
				abandon: 'Scheduled run: the operator abandoned it at a handoff',
			}
		return { leave: true }
	}
	input.say(
		`The scheduled job ${park.job.name} is waiting for your approval. Approve runs exactly this batch; the rest of the work stays under the job’s rules and on its model (${describeModel(park.model)}), and asks you again, one batch at a time.`,
	)
	const answer = await ask({
		sessionId: input.sessionId as never,
		turnId: park.turnId as never,
		toolCalls: park.toolCalls,
	})
	// The rules are read before the turn goes on; this turn's own stay as they were compiled.
	const resumed = resumeWith(
		answer.kind === 'reject'
			? {
					action: 'reject_tools',
					feedback: answer.feedback ?? DECLINED_TOOL_CALL_FEEDBACK,
				}
			: { action: 'approve_tools' },
	)
	if (answer.kind !== 'reject' && input.choose) {
		await offerForLater(input.home, park, input.choose, input.say)
	}
	return resumed
}

const ONCE = 'once'
const LATER = 'later'

/**
 * After an approval: whether later runs of the job may do the same without asking. The rules are
 * said first and nothing is saved unless the person picks it; Esc keeps the approval to this run.
 */
async function offerForLater(
	home: string,
	park: ScheduledPark,
	choose: QuestionFn,
	say: (text: string) => void,
): Promise<void> {
	const offer = laterOffer(park.job, park.toolCalls, {
		layers: jobLayers(park.job, home),
		namzuHome: home,
	})
	if (!offer) return
	say(
		[
			`Later runs of ${park.job.name} could do this without asking:`,
			...offer.words.map((words) => `  ${terminalDisplayText(words).replace(/\s+/g, ' ')}`),
			...(offer.others > 0
				? [
						`${offer.others === 1 ? 'One other step' : `${offer.others} other steps`} of this approval would still be asked about.`,
					]
				: []),
		].join('\n'),
	)
	const choice = await choose({
		questionId: `schedule-later:${park.runId}:${offer.token.slice(0, 16)}`,
		header: park.job.name,
		question: 'Also allow it in later runs of this task?',
		options: [
			{ id: ONCE, label: 'Only this run', description: 'Later runs ask again' },
			{
				id: LATER,
				label: 'Also in later runs',
				description: 'Saved to the task; you can take it back',
			},
		],
		multiSelect: false,
		allowFreeText: false,
	})
	if (choice.kind !== 'answer' || !choice.selectedOptionIds.includes(LATER)) return
	const current = readJob(schedulePaths(home), park.job.id)
	if (!current || current.revision !== park.job.revision) {
		say(
			`${park.job.name} changed meanwhile, so nothing was saved. The approval holds for this run.`,
		)
		return
	}
	const saved = saveAllowed(schedulePaths(home), current, offer.rules, 'tui')
	say(
		saved.ok
			? `Saved. /schedule show ${park.job.name} lists what later runs may do, and how to take it back.`
			: saved.message,
	)
}
