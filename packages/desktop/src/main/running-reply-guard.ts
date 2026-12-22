import { threadsStillWorking } from '../shared/thread-work.js'

/** What the window needs from Electron's dialog, so the question can be tested without Electron. */
export interface MessageDialog {
	showMessageBox(options: {
		type: 'warning'
		title: string
		message: string
		detail: string
		buttons: string[]
		defaultId: number
		cancelId: number
		noLink: boolean
	}): Promise<{ response: number }>
}

export const KEEP_WORKING = 0
export const QUIT_AND_STOP = 1

interface ShutdownWork {
	replies: number
	jobs: number
	/** Threads of projects that work or wait to go on. */
	threads?: number
	/** Scheduled runs that quitting would end. */
	scheduled?: number
	/** Messages not sent yet. They are kept, so they are no reason to ask by themselves. */
	waiting?: number
}

/** The wording, kept in one place so the question and its tests agree. */
export function stopQuestion({
	replies,
	jobs,
	threads = 0,
	scheduled = 0,
	waiting = 0,
}: ShutdownWork) {
	const running = [
		replies
			? replies === 1
				? 'A reply is still running.'
				: `${replies} replies are still running.`
			: undefined,
		jobs
			? jobs === 1
				? 'A background task is still running.'
				: `${jobs} background tasks are still running.`
			: undefined,
		threads ? `${threadsStillWorking(threads)}.` : undefined,
		scheduled
			? scheduled === 1
				? 'A scheduled task is still running.'
				: `${scheduled} scheduled tasks are still running.`
			: undefined,
	].filter((line) => line !== undefined)
	const message = running.join(' ')
	const consequence = `If you quit now, Namzu stops ${replies + jobs + threads + scheduled === 1 ? 'it' : 'them'}.`
	const replyRecord =
		replies === 0
			? undefined
			: replies === 1
				? 'The conversation will say it was stopped because Namzu was closed.'
				: 'Each conversation will say it was stopped because Namzu was closed.'
	const threadRecord = threads
		? `You can resume ${threads === 1 ? 'the thread' : 'threads'} from the project when you open Namzu again.`
		: undefined
	const kept = waiting
		? `${waiting === 1 ? 'The waiting message is' : 'Waiting messages are'} kept and not sent until you resume.`
		: undefined
	return {
		type: 'warning' as const,
		title: running.length > 1 ? 'Work is still running' : message.slice(0, -1),
		message,
		detail: [consequence, replyRecord, threadRecord, kept].filter(Boolean).join(' '),
		buttons: ['Keep working', 'Quit and stop'],
		defaultId: KEEP_WORKING,
		cancelId: KEEP_WORKING,
		noLink: true,
	}
}

/**
 * Asks before quitting while work runs. A second close request joins the open question.
 */
export class RunningReplyGuard {
	private asking: Promise<boolean> | undefined
	private confirmed = false
	constructor(private readonly dialog: MessageDialog) {}
	/** Returns undefined when quitting can proceed without a question. */
	confirm(work: ShutdownWork): Promise<boolean> | undefined {
		if (this.asking) return this.asking
		if (
			this.confirmed ||
			(work.replies === 0 && work.jobs === 0 && !work.threads && !work.scheduled)
		)
			return
		this.asking = this.dialog
			.showMessageBox(stopQuestion(work))
			.then((result) => {
				this.confirmed = result.response === QUIT_AND_STOP
				return this.confirmed
			})
			.finally(() => {
				this.asking = undefined
			})
		return this.asking
	}
}
