import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type { ScheduleResultAnswer, ScheduleResultsAnswer } from '../shared/schedule-protocol.js'
import { ClockIcon } from './icons.js'
import { useSchedule } from './schedule-store.js'
import { resultSentence } from './scheduled-results-model.js'
import { Button } from './ui/button.js'
import './scheduled-results.css'

type Bridge = Pick<DesktopApi, 'scheduleResults' | 'scheduleJobs' | 'scheduleService'>

/** A result that waited for the conversation to be free arrives with no other sign. */
const RECHECK_MS = 30_000

/**
 * The results posted to the open conversation. They are read again when a run of any task moves,
 * when the conversation stops replying (a result waits for that) and now and then.
 */
export function useScheduledResults(
	api: Bridge,
	sessionId: string,
	replying: boolean,
): ScheduleResultsAnswer | undefined {
	const schedule = useSchedule(api, false)
	const moved = (schedule.jobs?.jobs ?? [])
		.map((job) => `${job.lastRun?.runId ?? ''}:${job.activeRun?.status ?? ''}`)
		.join(' ')
	const [read, setRead] = useState<{ sessionId: string; answer: ScheduleResultsAnswer }>()
	const newest = useRef(0)
	const load = useCallback(async () => {
		if (!api.scheduleResults || !sessionId) return
		const mine = ++newest.current
		try {
			const answer = await api.scheduleResults(sessionId)
			if (mine === newest.current && answer) setRead({ sessionId, answer })
		} catch {
			// What is shown stays; the next look asks again.
		}
	}, [api, sessionId])
	useEffect(() => {
		void moved
		if (replying) return
		void load()
		const timer = setInterval(() => void load(), RECHECK_MS)
		return () => clearInterval(timer)
	}, [load, moved, replying])
	return read?.sessionId === sessionId ? read.answer : undefined
}

/** One posted result, in the conversation at the time the run ended. The model never reads it. */
export function ScheduledResultRow({
	result,
	onOpen,
}: {
	result: ScheduleResultAnswer
	/** Opens the run's own conversation; absent where it cannot be opened from here. */
	onOpen?: (result: ScheduleResultAnswer) => void
}) {
	const sentence = resultSentence(result, new Date())
	return (
		<section className="scheduled-result" aria-label={sentence}>
			<ClockIcon aria-hidden="true" />
			<div className="scheduled-result-body">
				<p className="scheduled-result-lead">{sentence}</p>
				{result.summary && <p>{result.summary}</p>}
				{result.reason && <p className="scheduled-result-reason">{result.reason}</p>}
			</div>
			{onOpen && result.sessionId && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					aria-label={`Open the run of ${result.jobName}`}
					onClick={() => onOpen(result)}
				>
					Open run
				</Button>
			)}
		</section>
	)
}
