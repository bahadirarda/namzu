/** What reaches the session from outside a reply: background jobs and monitors, messages of agents. */

import { formatJobExitNotice } from '@namzu/sdk'

import { childMessageNotice, childMessageRow } from './agent-transcript-rows.js'
import type { AppScope } from './app-scope.js'
import { describeJobExit } from './app-words.js'
import { endedBackgroundRow, jobExitRow, monitorEndRow } from './job-exit-row.js'
import { createMonitorEventTracker, monitorRunningNote } from './monitor-event-rows.js'
import { tokenColor } from './theme.js'

/** What App hands over, by the names it has there. */
type WatchJobsScope = Pick<
	AppScope,
	| 'setMessages'
	| 'session'
	| 'wakeLedgerRef'
	| 'monitorEventRowsRef'
	| 'setJobSnapshot'
	| 'setNoticeVersion'
	| 'previousSessionRef'
	| 'pushMessage'
>

export function watchJobsIn(app: WatchJobsScope) {
	const { setMessages, session, wakeLedgerRef, monitorEventRowsRef, setJobSnapshot } = app
	const { setNoticeVersion, previousSessionRef, pushMessage } = app

	const notices = wakeLedgerRef.current.startJobs(session)
	setJobSnapshot({ ownerSession: session, jobs: session?.jobs?.() ?? [] })
	if (!session?.onJobExit) return
	// Something a monitor said, or its end, arrived: an idle session looks
	// again at whether to wake. The ledger itself lives on the session.
	const offMonitors = session.monitors?.onChange(() => {
		if (previousSessionRef.current !== session) return
		setNoticeVersion((version) => version + 1)
	})
	// What a monitor says is drawn as it arrives, in the batches the model
	// reads, before any turn it starts: the row is the reason for that turn.
	const eventRows = createMonitorEventTracker()
	monitorEventRowsRef.current = eventRows
	const offEvents = session.monitors?.onEvent?.((event) => {
		if (previousSessionRef.current !== session) return
		const { rows, delivered } = eventRows.next(event)
		for (const row of rows) {
			pushMessage('system', row.text, false, undefined, row.detail)
		}
		if (event.kind === 'output') {
			setMessages((rowsNow) =>
				rowsNow.map((message) =>
					message.shell?.jobId === event.jobId && message.shell.background
						? { ...message, shell: { ...message.shell, note: monitorRunningNote(delivered) } }
						: message,
				),
			)
		}
	})
	const offExits = session.onJobExit((job) => {
		// The visible running-shell count belongs to the session even when
		// the kernel owns this exit's model/transcript notice.
		if (previousSessionRef.current !== session || wakeLedgerRef.current.jobs() !== notices) return
		setJobSnapshot({ ownerSession: session, jobs: session.jobs?.() ?? [] })
		// The row of the call that started it, or moved it here, stops saying it runs.
		setMessages((rowsNow) =>
			rowsNow.map((message) => endedBackgroundRow(message, job, eventRows.delivered(job.id))),
		)
		if (job.kind === 'monitor') {
			// A monitor's end is told in the monitor's own words, and its notice
			// for the model sits in the session's monitor ledger, not in the
			// plain job notices.
			if (wakeLedgerRef.current.markJobShown(job.id)) {
				const row = monitorEndRow(job, session.monitors?.stats(job.id) ?? { stdoutChars: 0 })
				pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
			}
			return
		}
		// A job that ended on its own is told with the same facts the kernel's
		// own notice carries (how long it ran, where its output is), so the
		// model does not look the job up to learn them.
		const text =
			job.status === 'killed'
				? describeJobExit({
						jobId: job.id,
						command: job.command,
						status: job.status === 'killed' ? 'killed' : 'exited',
						...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
						...(job.signal ? { signal: job.signal } : {}),
					})
				: formatJobExitNotice(job)
		// SDK delivery can run before this listener on a host with different
		// subscription order. The tombstone keeps that acknowledged exit out of
		// the next turn even when its UI event arrives later.
		if (wakeLedgerRef.current.noteJobExit(notices, job.id, text, job.status !== 'killed')) {
			setNoticeVersion((version) => version + 1)
		}
		if (wakeLedgerRef.current.markJobShown(job.id)) {
			const row = jobExitRow({
				command: job.command,
				...(job.description !== undefined ? { description: job.description } : {}),
				status: job.status === 'killed' ? 'killed' : 'exited',
				...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
				...(job.exitNote ? { exitNote: job.exitNote } : {}),
				...(job.signal ? { signal: job.signal } : {}),
				...(job.exitedAt !== undefined ? { runtimeMs: job.exitedAt - job.startedAt } : {}),
			})
			pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
		}
	})
	return () => {
		offMonitors?.()
		offEvents?.()
		offExits()
	}
}

/** What App hands over, by the names it has there. */
type WatchAgentMessagesScope = Pick<
	AppScope,
	| 'session'
	| 'wakeLedgerRef'
	| 'leavingConversationRef'
	| 'setNoticeVersion'
	| 'previousSessionRef'
	| 'scopeRef'
	| 'pushMessage'
>

export function watchAgentMessagesIn(app: WatchAgentMessagesScope) {
	const { session, wakeLedgerRef, leavingConversationRef, setNoticeVersion } = app
	const { previousSessionRef, scopeRef, pushMessage } = app

	return session?.onSubagentMessage?.((message) => {
		if (
			previousSessionRef.current !== session ||
			scopeRef.current?.sessionId !== message.parentSessionId ||
			message.parentSessionId === leavingConversationRef.current
		) {
			// A teammate outlives a cleared conversation, and its mail is already marked read: say
			// so on screen instead of letting the answer vanish. The model of this conversation
			// does not get it, because it was written for another one.
			if (message.teammate && previousSessionRef.current === session) {
				const row = childMessageRow(message)
				pushMessage(
					'tool',
					`${row.content} (for an earlier conversation)`,
					false,
					'›',
					row.detail,
					tokenColor('text.muted'),
					row.hint,
					'agent-result',
				)
			}
			return
		}
		// A teammate's message is a row of the team's own mail (folded, in its colour); the model
		// still hears it here.
		if (!message.teammate || !session?.team?.onMail) {
			const row = childMessageRow(message)
			pushMessage(
				'tool',
				row.content,
				false,
				'›',
				row.detail,
				tokenColor('text.muted'),
				row.hint,
				'agent-result',
			)
		}
		wakeLedgerRef.current.noteChildMessage(childMessageNotice(message))
		// No `notify()`: a message queued for the next turn does not release a wait the
		// running turn is in (it is queued at `next` priority); the turn
		// takes it at its next request boundary, an idle session wakes for it below.
		setNoticeVersion((version) => version + 1)
	})
}
