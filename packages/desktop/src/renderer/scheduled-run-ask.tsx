import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopApi, PermissionResponse, PermissionView } from '../shared/protocol.js'
import type {
	ScheduleAnswerKind,
	ScheduleAsk,
	ScheduleAskAnswer,
	ScheduleJobSummaryAnswer,
} from '../shared/schedule-protocol.js'
import { ComposerApproval } from './composer-approval.js'
import { ComposerHandoff } from './composer-handoff.js'
import { ClockIcon, TriangleAlertIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { refreshSchedule, useSchedule } from './schedule-store.js'
import { describeRunHandoff, runAskLead } from './scheduled-run-ask-model.js'
import './scheduled-run-ask.css'

type Bridge = Pick<
	DesktopApi,
	'scheduleJobs' | 'scheduleService' | 'scheduleAsk' | 'scheduleAnswer'
>

/** What a card could not say yet is asked again this often while the run waits. */
const RECHECK_MS = 10_000

/**
 * A scheduled run that stopped for the person: the calls it holds (or what it needs done), with the
 * answer. The scheduler carries the run on under the task's own rules and model. Nothing is drawn
 * where the engine cannot take an answer.
 */
export function ScheduledRunAsk({
	api,
	job,
	takeFocus = true,
	onAnswered,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	/** Whether a new card takes the keyboard, as a live request does in its conversation. */
	takeFocus?: boolean
	/** An answer went through: what the page around the card reads may have changed with it. */
	onAnswered?: () => void
}) {
	const [read, setRead] = useState<ScheduleAskAnswer | null>()
	const [failure, setFailure] = useState<string>()
	const [said, setSaid] = useState<string>()
	const newest = useRef(0)
	const load = useCallback(async () => {
		if (!api.scheduleAsk) return
		const mine = ++newest.current
		try {
			const answer = await api.scheduleAsk(job.id)
			if (mine !== newest.current) return
			setRead(answer)
		} catch (error) {
			if (mine === newest.current)
				setFailure(plainErrorText(error, 'read what this run is waiting for'))
		}
	}, [api, job.id])
	// The list's own word on the run: another wait or a finished run reads the card again.
	const state = [
		job.activeRun?.status,
		job.activeRun?.since,
		job.activeRun?.sessionId,
		job.activeRun?.answered,
		job.activeRun?.handoff,
		job.lastRun?.runId,
	].join(' ')
	useEffect(() => {
		void state
		void load()
		const timer = setInterval(() => void load(), RECHECK_MS)
		return () => clearInterval(timer)
	}, [load, state])
	const ask = read?.ask

	const answer = async (
		kind: ScheduleAnswerKind,
		feedback?: string,
		later?: string,
	): Promise<boolean> => {
		if (!ask || !api.scheduleAnswer) return false
		setFailure(undefined)
		setSaid(undefined)
		try {
			const reply = await api.scheduleAnswer(job.id, ask.token, kind, feedback, later)
			if (!reply) {
				setFailure('This version of Namzu cannot answer a waiting run from here.')
				return false
			}
			if (reply.ok) {
				setSaid(reply.message)
				onAnswered?.()
			} else setFailure(reply.message)
			await Promise.all([refreshSchedule(api), load()])
			return reply.ok
		} catch (error) {
			setFailure(plainErrorText(error, 'answer the run'))
			return false
		}
	}

	const problem = failure ?? (read && !read.ok ? read.message : undefined)
	// A wait nobody answered in time is settled too: the scheduler takes no answer for it any more.
	const taken = ask?.answered !== undefined
	if (!ask && !problem && !said) return null
	return (
		<div className="scheduled-ask" data-testid="scheduled-ask">
			{ask && (
				<p className="scheduled-ask-lead">
					<ClockIcon aria-hidden="true" />
					<span>{runAskLead(ask, new Date())}</span>
				</p>
			)}
			<output className="scheduled-ask-said">{taken ? answeredLine(ask) : (said ?? '')}</output>
			{(problem ?? ask?.blocked ?? ask?.note) && (
				<p className="scheduled-ask-problem" role="alert">
					<TriangleAlertIcon aria-hidden="true" />
					<span>{problem ?? ask?.blocked ?? ask?.note}</span>
				</p>
			)}
			{ask && !taken && ask.kind === 'approval' && (
				<ComposerApproval
					// Another wait is another card: no note or answered press goes over to it.
					key={ask.token}
					permission={permissionOf(ask)}
					count={1}
					folder={job.folder}
					conversationAllowance={false}
					takeFocus={takeFocus}
					lasting={laterChoice(ask, (token) => answer('approve', undefined, token))}
					onRespond={(_: PermissionView, response: PermissionResponse) =>
						// Their own words: the run puts them to the model as theirs.
						response.outcome === 'reject' ? answer('decline', response.note) : answer('approve')
					}
				/>
			)}
			{ask && !taken && ask.kind === 'handoff' && ask.handoff && (
				<ComposerHandoff
					key={ask.token}
					handoff={{ turnId: ask.runId, checkpointId: ask.token, ...ask.handoff }}
					body={describeRunHandoff(ask.handoff)}
					disabled={Boolean(ask.blocked)}
					onContinue={() => answer('continue')}
					onStop={() => answer('abandon')}
				/>
			)}
		</div>
	)
}

/** The yes that also saves rules to the task, where the scheduler offers one. */
function laterChoice(ask: ScheduleAsk, accept: (token: string) => Promise<boolean>) {
	const later = ask.later
	if (!later || ask.blocked) return undefined
	return {
		label: 'Accept for later runs too',
		lead: '“Accept for later runs too” saves this to the task, and you can remove it there:',
		items: later.rules,
		note:
			later.others > 0
				? `${later.others === 1 ? 'One other step here' : `${later.others} other steps here`} would still be asked about.`
				: undefined,
		onAllow: () => accept(later.token),
	}
}

/** The held calls as the card of a live request reads them. */
const permissionOf = (ask: ScheduleAsk): PermissionView => ({
	id: `scheduled:${ask.runId}:${ask.token}`,
	sessionId: ask.sessionId,
	projectId: '',
	calls: ask.calls,
})

function answeredLine(ask: ScheduleAsk | undefined): string {
	if (ask?.answered === 'unanswered')
		return ask.kind === 'approval'
			? 'Nobody answered in time, so this was declined. The run carries on once its folder is free.'
			: 'Nobody answered in time. The run stops once its folder is free.'
	const word =
		ask?.answered === 'approve'
			? 'Approved.'
			: ask?.answered === 'decline'
				? 'Declined.'
				: 'Answered.'
	return `${word} The run carries on once its folder is free.`
}

/** The last state of each run conversation this window has read, so each change is read once. */
const readAt = new Map<string, string>()

/**
 * The same card in the run's own conversation. It also reads the conversation again when the run
 * has moved on, since the scheduler writes to it without this window hearing.
 */
export function ScheduledRunDock({
	api,
	sessionId,
	onMoved,
}: {
	api: Bridge
	sessionId: string
	/** The run of this conversation changed; `waiting` while it still needs the person. */
	onMoved: (sessionId: string, waiting: boolean) => Promise<unknown>
}) {
	const [close, setClose] = useState(false)
	const schedule = useSchedule(api, close)
	const jobs = schedule.jobs?.jobs
	const active = jobs?.find((job) => job.activeRun?.sessionId === sessionId)
	// The newest of them: several tasks may go on in one conversation.
	const last = active
		? undefined
		: jobs
				?.filter((job) => job.lastRun?.sessionId === sessionId)
				.sort((a, b) => (b.lastRun?.endedAt ?? '').localeCompare(a.lastRun?.endedAt ?? ''))[0]
	const tied = Boolean(active)
	useEffect(() => setClose(tied), [tied])
	const stamp = active
		? `${active.activeRun?.status} ${active.activeRun?.since ?? ''}`
		: last
			? `ended ${last.lastRun?.runId} ${last.lastRun?.endedAt}`
			: ''
	const waiting = active?.activeRun?.status === 'awaiting-approval'
	const moved = useRef(onMoved)
	moved.current = onMoved
	useEffect(() => {
		if (!stamp) return
		if (readAt.get(sessionId) === stamp) return
		// Kept only once the read went through, so a failed one is made again.
		void moved.current(sessionId, waiting).then(
			() => readAt.set(sessionId, stamp),
			() => undefined,
		)
	}, [sessionId, stamp, waiting])
	if (!active) return null
	if (waiting) return <ScheduledRunAsk api={api} job={active} />
	return (
		<output className="scheduled-ask-running">
			This scheduled run is still working. The conversation shows the rest when it finishes.
		</output>
	)
}
