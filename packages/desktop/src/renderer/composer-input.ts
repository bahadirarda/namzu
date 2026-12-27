/** Pure decisions behind the composer's paste, attachment and queue copy. */
import { PASTE_FILE_NAME } from '../shared/attachment-limits.js'

export type PasteDecision =
	| { action: 'default' }
	| { action: 'import' }
	| { action: 'notice'; notice: string }

/**
 * Text wins when a clipboard carries both: Office and web copies add an image
 * rendering of the text, and attaching that would discard what the user pasted.
 * Files alone are never swallowed silently when they cannot be attached.
 */
export function decidePaste({
	text,
	fileCount,
	importDisabled,
	attachmentsSupported,
}: {
	text: string
	fileCount: number
	importDisabled: boolean
	attachmentsSupported: boolean
}): PasteDecision {
	if (fileCount === 0 || text.length > 0) return { action: 'default' }
	if (!importDisabled) return { action: 'import' }
	return {
		action: 'notice',
		notice: attachmentsSupported
			? 'Files can’t be attached here.'
			: 'This engine doesn’t take attachments yet.',
	}
}

export const UNSUPPORTED_ATTACHMENTS_HINT = 'Remove attachments to send with this engine.'

export const PARKED_QUEUE_COPY = 'Paused — these start after your next message finishes.'

/** What the Stop button's tooltip says. */
export function stopTooltip(input: {
	waitingOnPerson: boolean
	/** The engine takes a message while a reply is running. */
	liveInputSupported: boolean
}): string {
	if (input.waitingOnPerson)
		return 'Stop this reply · Esc. The action waiting for you will not run.'
	if (!input.liveInputSupported)
		return 'Stop · Esc. This engine can’t take a new message while it works.'
	return 'Stop · Esc'
}

/** What the message box and the saved draft hold at most. */
export const DRAFT_LIMIT = 50000

/**
 * How many characters of a paste the box could not take. The box cuts a paste at its limit without
 * saying so, so the person is told what was left out.
 */
export function pasteOverflow({
	current,
	selectionStart,
	selectionEnd,
	pasted,
	limit = DRAFT_LIMIT,
}: {
	current: string
	selectionStart: number
	selectionEnd: number
	pasted: string
	limit?: number
}): number {
	const kept = current.length - Math.abs(selectionEnd - selectionStart)
	return Math.max(0, kept + pasted.length - limit)
}

/** The file a paste too long for the box becomes, so none of it is cut off. */
export function pasteAsFile(text: string): File {
	return new File([text], PASTE_FILE_NAME, { type: 'text/plain' })
}

export const PASTE_FILED_NOTICE = 'Too long for the box. Adding it as a text file.'
export const PASTE_HELD_BACK_NOTICE =
	'Too long for the box, and a file can’t be added right now. Nothing was pasted.'

export function pasteOverflowNotice(left: number, limit = DRAFT_LIMIT): string {
	return `The box holds ${limit.toLocaleString('en-US')} characters, so the last ${left.toLocaleString('en-US')} of that paste ${left === 1 ? 'was' : 'were'} left out.`
}

/** The key that goes with Enter to hold a message for after the reply, as this computer names it. */
export function queueModifierName(mac: boolean): string {
	return mac ? 'Cmd' : 'Ctrl'
}

/**
 * The one key the hints name for holding a message. Unchanged, Tab and Enter with Cmd (Ctrl) both
 * hold, and the chord is the one named; changed, it is the person's own key, or none.
 */
export function queueKeyName(mac: boolean, changed: string | null | undefined): string | null {
	return changed === undefined ? `${queueModifierName(mac)}+Enter` : changed
}

/**
 * The empty message box's invitation: one short line that never wraps, so the box stays one line
 * high. Only while a reply runs that takes messages does it name the key that holds one for later;
 * the other keys are on the send and stop tooltips, and `composerBoxDescription` says to a screen
 * reader what else the box does.
 */
export function composerPlaceholder(input: {
	compact: boolean
	cliMode: boolean
	cliLabel: string
	/** A waiting message can be taken back with the up arrow. */
	editableQueued: boolean
	hasDraft: boolean
	/** A request waits for the person; its card is above the box. */
	waitingOnPerson?: boolean
	running: boolean
	/** Enter reaches the running reply instead of waiting behind it. */
	liveInputSupported: boolean
	mac: boolean
	/** The "/" list is offered here, so the empty box says how to reach it. */
	slashMenu?: boolean
	/** The keys that hold a message for later, when the person changed them; `null` when none does. */
	queueKey?: string | null
	/** Set when sending queues: the keys that reach the running reply instead. */
	sendNowKey?: string
	/** Voice input is on and hears the person: what they say comes before any other hint. */
	listening?: boolean
}): string {
	if (input.listening) return 'Listening…'
	if (input.cliMode) return `Optional first message for ${input.cliLabel} in a terminal`
	// While a card waits, its keys are the card's, so the queue key is not offered.
	if (input.running && input.liveInputSupported && !input.waitingOnPerson) {
		if (input.sendNowKey) return `${input.sendNowKey} to send now`
		const key = queueKeyName(input.mac, input.queueKey)
		if (key) return `${key} to queue`
	}
	if (input.slashMenu) return 'Type / for commands'
	return input.compact ? 'Send a message' : 'Ask Namzu anything'
}

/**
 * What a screen reader hears with the box, beyond its invitation: that a message waits for the
 * reply to end, what it does to an open request, and how a waiting one is taken back.
 */
export function composerBoxDescription(input: {
	cliMode: boolean
	editableQueued: boolean
	hasDraft: boolean
	waitingOnPerson?: boolean
	running: boolean
	liveInputSupported: boolean
	/** The key that sends and the one that takes a message back; `null` when the person unbound it. */
	sendKey?: string | null
	recallKey?: string | null
}): string | undefined {
	if (input.cliMode) return undefined
	const sendKey = input.sendKey === undefined ? 'Enter' : input.sendKey
	const recallKey = input.recallKey === undefined ? '↑' : input.recallKey
	const lines: string[] = []
	if (input.waitingOnPerson)
		lines.push(
			input.liveInputSupported
				? 'A message here closes the request.'
				: 'A message here queues; the request stays open.',
		)
	else if (input.running && !input.liveInputSupported && sendKey)
		lines.push(`${sendKey} sends after this reply.`)
	if (input.editableQueued && !input.hasDraft && recallKey)
		lines.push(`Press ${recallKey} to edit queued messages.`)
	return lines.join(' ') || undefined
}

/** The full hint, for the box's tooltip, when the short one leaves something out. */
export function composerPlaceholderTitle(input: {
	cliMode: boolean
	editableQueued: boolean
	hasDraft: boolean
	waitingOnPerson?: boolean
	running: boolean
	liveInputSupported: boolean
	mac: boolean
	/** The key that sends; `null` when the person unbound it. */
	sendKey?: string | null
	/** The keys that hold a message, when the person changed them; `null` when none does. */
	queueKey?: string | null
	/** Set when sending queues: the keys that reach the running reply instead. */
	sendNowKey?: string
}): string | undefined {
	if (input.cliMode || !input.running || !input.liveInputSupported) return undefined
	if (input.editableQueued && !input.hasDraft) return undefined
	if (input.waitingOnPerson && !input.hasDraft) return undefined
	const sendKey = input.sendKey === undefined ? 'Enter' : input.sendKey
	const queueKey =
		input.queueKey === undefined ? `${queueKeyName(input.mac, undefined)} or Tab` : input.queueKey
	const lines: string[] = []
	if (input.sendNowKey) {
		if (sendKey) lines.push(`${sendKey} sends after this reply`)
		lines.push(`${input.sendNowKey} sends now`)
		return lines.join(' · ')
	}
	if (sendKey) lines.push(`${sendKey} sends now`)
	if (queueKey) lines.push(`${queueKey} sends after this reply`)
	return lines.join(' · ') || undefined
}
