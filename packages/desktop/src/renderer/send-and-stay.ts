/**
 * What a message sent by a person who stays on the new conversation screen leaves behind for the
 * next one: the pane, its settings, and a chat folder of its own.
 */
import type { ConversationView, DraftSettings } from '../shared/protocol.js'
import { currentReviewMode } from '../shared/review-modes.js'
import { EMPTY_CONVERSATION_TITLE } from './project-draft-reuse.js'

/**
 * The tab the home of a pane is held over: the one that was in front, or in a pane that had none the
 * conversation just made, which joined it and must not be opened by that.
 */
export function tabHomeHolds(front: string, made: string): string {
	return front || made
}

/**
 * The new conversation screen's settings for the next message, when they are not the ones it has:
 * Full access is chosen and confirmed for one conversation, so it does not wait for another.
 */
export function settingsForNextTask(saved: DraftSettings): DraftSettings | undefined {
	const mode = saved.options?.permissionMode
	if (!mode || currentReviewMode(mode) !== 'bypass') return undefined
	const { permissionMode: _, ...options } = saved.options ?? {}
	return { ...saved, options }
}

/**
 * Whether a chat's folder is already another message's: a conversation in it has a name or words, or
 * one is on its way to it from this window, which neither of the two shows yet.
 */
export function chatTaken(
	projectId: string,
	rows: readonly Pick<ConversationView, 'id' | 'projectId' | 'title'>[],
	here: {
		words: (id: string) => boolean
		sending: ReadonlySet<string>
		outgoing: readonly { owner: string }[]
	},
): boolean {
	return rows.some(
		(row) =>
			row.projectId === projectId &&
			(row.title !== EMPTY_CONVERSATION_TITLE ||
				here.words(row.id) ||
				here.sending.has(row.id) ||
				here.outgoing.some((message) => message.owner === row.id)),
	)
}

/** A press on Enter that waits for the box: the words it was pressed on, and how they were to go. */
export interface HeldPress {
	owner: string
	words: string
	delivery: 'current' | 'queue'
	/** The model, mode and place as they were, for a press that waits for files. */
	choices?: string
	/** A reply was running: a Stop or a failure of it drops the press. */
	running?: boolean
	/** On the start screen: the person stays there. */
	stay?: boolean
	/** Pressed while the picked conversation was still being read: it waits for the read. */
	reading?: boolean
}

/** A kept press goes out as it was pressed: a person who chose to stay stays. */
export function sendHeld(
	press: Pick<HeldPress, 'delivery' | 'stay'>,
	send: (
		delivery: HeldPress['delivery'],
		given: undefined,
		inFolder: false,
		accepted: undefined,
		keptByCard: false,
		stay: boolean | undefined,
	) => Promise<void>,
): Promise<void> {
	return send(press.delivery, undefined, false, undefined, false, press.stay)
}

/**
 * A press kept while a conversation was being read, as it goes out once the read ends: what was
 * read may say that a reply is running, which the press could not know. A person whose messages
 * wait for a running reply has this one wait too.
 */
export function pressAfterRead(
	press: HeldPress,
	found: { running: boolean; liveInputSupported: boolean },
	followUp: 'steer' | 'queue' | undefined,
): HeldPress {
	return press.reading && followUp === 'queue' && found.running && found.liveInputSupported
		? { ...press, delivery: 'queue' }
		: press
}

/**
 * Whether the read a kept press waits for is still out. The pane can stop saying that it reads before
 * the read has answered, so what a send needs from that answer is asked as well.
 */
export function readStillOut(found: {
	restoring: boolean
	/** The box has the models of this conversation. */
	providers: boolean
	/** The box has the files of this conversation. */
	files: boolean
}): boolean {
	return found.restoring || !found.providers || !found.files
}

/**
 * The kept press once a conversation was made for the message sent before it: it goes there with a
 * box that does, and stays with the start screen's box when the person stays on it.
 */
export function pressOnceMade(
	press: HeldPress | undefined,
	box: string,
	made: string,
	staying: boolean,
): HeldPress | undefined {
	return !staying && press?.owner === box ? { ...press, owner: made } : press
}

/**
 * Whether a send that failed takes the kept press with it. A box that was freed holds the next
 * message by now, so a press kept there is not this failure's.
 */
export function failureDropsPress(
	press: HeldPress | undefined,
	box: string,
	made: string,
	freed: boolean,
): boolean {
	return press !== undefined && ((!freed && press.owner === box) || press.owner === made)
}

/**
 * Which files of a box go with it to another conversation; `undefined` is all of them. Those of a
 * message kept there as not sent stay with it, and from a box the person stays in only the files of
 * the message being sent go (`message`): what was added since is the next one's.
 */
export function filesToMove(
	box: readonly { id: string }[],
	unheld: readonly { id: string }[],
	message?: readonly string[],
): string[] | undefined {
	if (message) return [...message]
	return unheld.length < box.length ? unheld.map((file) => file.id) : undefined
}
