import { threadsStillWorking } from '../shared/thread-work.js'
import type { UnsavedItem } from '../shared/unsaved-work-protocol.js'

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

/** What holds changes of its own that a quit, or a closing window, would lose. */
export interface HeldWork {
	/** Editors and forms of the windows. */
	unsaved?: readonly UnsavedItem[]
	/** A window did not say what it holds. */
	unanswered?: boolean
	/** Voice input is on: what was said has not all become text yet. */
	voice?: boolean
}

export interface ShutdownWork extends HeldWork {
	replies: number
	jobs: number
	threads?: number
	/** Other things under way that a quit would cut off, each as a sentence. */
	underWay?: readonly string[]
	/** Scheduled runs that the quit would end with the engine that started them. */
	scheduled?: number
	/** Messages that are kept and not sent until the person resumes. */
	waiting?: number
	/** Waiting messages that could not be written to disk. */
	waitingUnsaved?: boolean
	/** A waiting message has a file that is not kept with it. */
	waitingWithoutFiles?: boolean
	/** Attached files that no file of the app keeps. */
	files?: readonly string[]
	/** Message boxes whose words could not be saved to disk. */
	drafts?: number
	/** A Quick Entry message that was not sent. */
	quickEntry?: boolean
	/** Words or requests the screen control bar has not sent. */
	controlBar?: boolean
	recording?: boolean
	/** A terminal the person used still runs. A busy one and an idle one cannot be told apart. */
	terminal?: boolean
}

export interface StopQuestion {
	type: 'warning'
	title: string
	message: string
	detail: string
	buttons: string[]
	defaultId: number
	cancelId: number
	noLink: true
	/** The button that goes on without saving. */
	goId: number
	/** The button that saves first, when everything a window holds can be saved. */
	saveId?: number
}

/** One line for each thing only memory holds, in the words the question names it by. */
function lost(work: Partial<ShutdownWork>): string[] {
	const lines = (work.unsaved ?? []).map((item) => item.what)
	if (work.drafts)
		lines.push(
			work.drafts === 1
				? 'Words in a message box that couldn’t be saved'
				: `Words in ${work.drafts} message boxes that couldn’t be saved`,
		)
	if (work.voice) lines.push('What voice input hasn’t turned into text yet')
	if (work.quickEntry) lines.push('A Quick Entry message that hasn’t been sent')
	if (work.controlBar) lines.push('Words in the Computer Use bar that haven’t been sent')
	if (work.recording)
		lines.push('A screen recording (press Send on its review sheet first to keep it)')
	if (work.files?.length) lines.push(`Attached files that aren’t kept: ${work.files.join(', ')}`)
	if (work.waitingUnsaved) lines.push('Waiting messages that couldn’t be saved')
	if (work.unanswered) lines.push('Whatever a window that isn’t answering holds')
	return lines
}

const list = (items: readonly string[]): string => items.map((item) => `• ${item}`).join('\n')

/** The buttons of a question about something that would be lost: Stay, and what leaving can do. */
function leaving(
	work: HeldWork,
	/** How many things the question names. */
	named: number,
	saveAndGo: string,
	go: string,
): Pick<StopQuestion, 'buttons' | 'goId' | 'saveId'> {
	// Saving is offered only when it leaves nothing behind: anything else needs the person to say
	// it may go.
	const savable = work.unsaved?.length === named && work.unsaved.every((item) => item.savable)
	return savable
		? { buttons: ['Stay', saveAndGo, go], saveId: 1, goId: 2 }
		: { buttons: ['Stay', go], goId: 1 }
}

/** The wording, kept in one place so the question and its tests agree. */
export function stopQuestion(work: ShutdownWork): StopQuestion {
	const { replies, jobs, threads = 0, scheduled = 0, waiting = 0 } = work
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
		...(work.underWay ?? []),
		work.terminal ? 'A terminal you used is still open.' : undefined,
	].filter((line) => line !== undefined)
	const stops = replies + jobs + threads + scheduled + (work.underWay?.length ?? 0)
	const consequence = stops
		? `If you quit now, Namzu stops ${stops === 1 ? 'it' : 'them'}.`
		: undefined
	const terminalEnds = work.terminal ? 'Quitting ends what runs in a terminal.' : undefined
	const replyRecord =
		replies === 0
			? undefined
			: replies === 1
				? 'The conversation will say it was stopped because Namzu was closed.'
				: 'Each conversation will say it was stopped because Namzu was closed.'
	const threadRecord = threads
		? `You can resume ${threads === 1 ? 'the thread' : 'threads'} from the project when you open Namzu again.`
		: undefined
	// Nothing is called kept that is not on disk.
	const without = work.waitingWithoutFiles ? ', without the files named above,' : ''
	const kept =
		waiting && !work.waitingUnsaved
			? `${waiting === 1 ? 'The waiting message is' : 'Waiting messages are'} kept${without} and not sent until you resume.`
			: undefined
	const effects = [consequence, terminalEnds, replyRecord, threadRecord, kept]
		.filter(Boolean)
		.join(' ')
	const items = lost(work)
	const message = running.join(' ')
	return {
		type: 'warning',
		title: items.length
			? 'Quitting loses unsaved work'
			: running.length > 1
				? 'Work is still running'
				: message.slice(0, -1),
		message: [message, items.length ? 'Quitting loses work that isn’t saved.' : '']
			.filter(Boolean)
			.join(' '),
		detail: [list(items), effects].filter(Boolean).join('\n\n'),
		...(items.length
			? leaving(work, items.length, 'Save and quit', 'Quit and discard')
			: { buttons: ['Keep working', 'Quit and stop'], goId: QUIT_AND_STOP }),
		defaultId: KEEP_WORKING,
		cancelId: KEEP_WORKING,
		noLink: true,
	}
}

/** The question a window asks before it closes on work only it holds; the app stays open. */
export function closeQuestion(work: HeldWork): StopQuestion {
	const items = lost({ unsaved: work.unsaved, unanswered: work.unanswered, voice: work.voice })
	return {
		type: 'warning',
		title: 'This window has unsaved work',
		message: 'Closing this window loses work that isn’t saved.',
		detail: list(items),
		...leaving(work, items.length, 'Save and close', 'Close and discard'),
		defaultId: KEEP_WORKING,
		cancelId: KEEP_WORKING,
		noLink: true,
	}
}

/**
 * Quitting stops replies, background tasks and terminals and forgets what only memory holds. When
 * there is any of that, the person is asked first. A second close request joins the open question.
 */
export class RunningReplyGuard {
	private pending: Promise<boolean> | undefined
	private approved = false
	private waiting = 0

	constructor(private readonly dialog: MessageDialog) {}

	/** A question or a notice of this quit is on the screen and waits for the person. */
	get questionOpen(): boolean {
		return this.waiting > 0
	}

	/** Shows a box that waits for the person. */
	async show<Answer>(box: () => Promise<Answer>): Promise<Answer> {
		this.waiting++
		try {
			return await box()
		} finally {
			this.waiting--
		}
	}

	/** What was agreed to did not happen. */
	takeBack(): void {
		this.approved = false
	}

	/**
	 * Undefined when the close may go on at once: nothing would be stopped or lost, or the person
	 * already chose. `save` saves what the windows hold and answers false when it could not.
	 */
	confirm(work: ShutdownWork, save?: () => Promise<boolean>): Promise<boolean> | undefined {
		if (this.approved) return undefined
		if (this.pending) return this.pending
		const { replies, jobs, threads = 0, scheduled = 0 } = work
		const running = replies + jobs + threads + scheduled + (work.underWay?.length ?? 0)
		if (!running && !work.terminal && !lost(work).length) return undefined
		const { goId, saveId, ...question } = stopQuestion(work)
		this.pending = this.show(() => this.dialog.showMessageBox(question))
			.then(async ({ response }) => {
				this.approved = response === goId || (response === saveId && (await save?.()) === true)
				return this.approved
			})
			.finally(() => {
				this.pending = undefined
			})
		return this.pending
	}
}
