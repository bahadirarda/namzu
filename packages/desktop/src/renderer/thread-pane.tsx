import { type ComponentProps, useCallback, useEffect, useState } from 'react'
import {
	type ThreadRow,
	canResolve,
	threadResolved,
	threadUnread,
} from '../shared/project-threads.js'
import type { AgentTranscriptPage, DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'
import { SubagentPane, type ThreadPaneParts } from './subagent-pane.js'
import { threadNamed, useThreadRows } from './thread-rows-store.js'
import { Button } from './ui/button.js'

type PaneProps = Omit<ComponentProps<typeof SubagentPane>, 'read' | 'send' | 'thread' | 'ofThread'>

/** Where a thread stands for someone about to write to it: whether they can, and what to know. */
export function threadComposer(row: ThreadRow): { open: boolean; note?: string } | undefined {
	// An engine that does not say keeps the panel it had.
	if (row.takesMessages === undefined) return undefined
	if (row.takesMessages) {
		if (row.status === 'needs-you')
			return { open: true, note: 'This thread is waiting for your answer.' }
		if (row.worktree && (row.status === 'done' || row.status === 'paused' || row.interrupted))
			return {
				open: true,
				note: 'Its own copy of the folder is closed. A message starts it again in a new copy, without its earlier conversation.',
			}
		if (row.status === 'done')
			return { open: true, note: 'Finished. A message starts it working again.' }
		if (row.status === 'paused' || row.interrupted)
			return { open: true, note: 'This thread is held. A message carries it on.' }
		return { open: true }
	}
	const note =
		row.status === 'stopped' && !row.interrupted
			? 'This thread was stopped. Ask the project conversation to start a new one.'
			: row.status === 'failed'
				? 'This thread failed. Ask the project conversation to start a new one.'
				: row.status === 'queued'
					? 'This thread has not started yet.'
					: row.status === 'waiting-limit'
						? 'Waiting for the provider’s limit. You can write once it carries on.'
						: row.status === 'paused' || row.interrupted
							? 'This thread is held. Resume it in the Threads list, then write to it.'
							: undefined
	return { open: false, ...(note ? { note } : {}) }
}

/**
 * The panel beside a project chat for one of its threads. The thread is followed by its name, so a
 * thread that carries on in a new conversation stays in the panel, and what the person looks at is
 * marked as seen.
 */
export function ThreadPane({
	api,
	owner,
	projectId,
	child,
	name,
	canSend,
	onShowRequest,
	...pane
}: PaneProps & {
	api: DesktopApi
	/** The project chat. */
	owner: string
	projectId: string
	/** The conversation the panel was opened on. */
	child: string
	/** The thread's name, when whatever opened the panel knew it. */
	name?: string | undefined
	/** The engine takes a message to a thread. */
	canSend: boolean
	/** Brings the thread's request into view in the project chat. */
	onShowRequest: (child: string) => void
}) {
	const { rows, marks, mark, refresh } = useThreadRows(api, owner, projectId)
	const row = name ? threadNamed(rows, name) : rows.find((item) => item.id === child)
	const id = row?.openable ? row.id : child
	const read = useCallback(
		(cursor?: number): Promise<AgentTranscriptPage> =>
			api.readAgent?.(owner, id, cursor) ?? Promise.reject(new Error('Transcript unavailable.')),
		[api, owner, id],
	)
	const threadName = row?.name
	const resolved = row !== undefined && threadResolved(row, marks)
	const unread = row !== undefined && threadUnread(row, marks)
	useEffect(() => {
		// A mark that could not be written leaves the thread unread, which the list still shows.
		if (unread && threadName) void mark(threadName, { seen: true }).catch(() => {})
	}, [unread, threadName, mark])

	const send =
		canSend && api.sendAgent
			? async (message: string) => {
					try {
						// Writing to a resolved thread takes it out of the resolved ones first.
						if (resolved && threadName) await mark(threadName, { resolved: false })
						await api.sendAgent?.(owner, row?.id ?? child, message)
					} catch (error) {
						throw new Error(plainErrorText(error, 'send your message'))
					}
					await refresh()
				}
			: undefined

	// Stopping is for good, and said here as in the Threads list; a paused thread can be stopped too.
	const [stopping, setStopping] = useState(false)
	const [stopProblem, setStopProblem] = useState<string>()
	const stoppable =
		row !== undefined &&
		api.stopAgent !== undefined &&
		(row.running || row.status === 'paused' || Boolean(row.interrupted))
	const stop = async (child: string) => {
		setStopping(true)
		setStopProblem(undefined)
		try {
			const answer = await api.stopAgent?.(owner, child)
			if (answer?.stopped === false) setStopProblem('This thread could not be stopped.')
			await refresh()
		} catch (error) {
			setStopProblem(plainErrorText(error, 'stop this thread'))
		} finally {
			setStopping(false)
		}
	}
	const resolvable = row !== undefined && Boolean(threadName) && Boolean(marks) && canResolve(row)

	const composer = row ? threadComposer(row) : undefined
	const parts: ThreadPaneParts | undefined = composer && {
		open: composer.open,
		...((composer.note && (canSend || !composer.open)) || stopProblem
			? {
					note: (
						<p className="subagent-pane-status">
							{stopProblem ? <span role="alert">{stopProblem}</span> : <span>{composer.note}</span>}
							{row?.status === 'needs-you' && (
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => onShowRequest(row.id)}
								>
									Show the request
								</Button>
							)}
						</p>
					),
				}
			: {}),
		...(row && (stoppable || resolvable)
			? {
					actions: (
						<>
							{stoppable && (
								<Button
									type="button"
									variant="ghost"
									size="xs"
									data-thread-stop
									disabled={stopping}
									onClick={() => void stop(row.id)}
								>
									Stop
								</Button>
							)}
							{resolvable && threadName && (
								<Button
									type="button"
									variant="ghost"
									size="xs"
									data-thread-resolve
									onClick={() =>
										void mark(threadName, { resolved: !resolved }).catch(() => {
											// The button keeps its word: nothing changed.
										})
									}
								>
									{resolved ? 'Reopen' : 'Resolve'}
								</Button>
							)}
						</>
					),
				}
			: {}),
	}

	return (
		<SubagentPane
			key={id}
			{...pane}
			read={read}
			{...(send ? { send } : {})}
			{...(parts ? { thread: parts } : {})}
			ofThread={row !== undefined || name !== undefined}
		/>
	)
}
