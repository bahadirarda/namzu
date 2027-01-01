/**
 * What a message sent by a person who stays on the new conversation screen leaves behind for the
 * next one: the pane, its settings, and a chat folder of its own.
 */
import type { ConversationView, DraftSettings } from '../shared/protocol.js'
import { currentReviewMode } from '../shared/review-modes.js'
import { EMPTY_CONVERSATION_TITLE } from './project-draft-reuse.js'
import { personWords } from './shell-mode.js'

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

/** What a box holds: at Enter, and once what Enter waited for is there. */
export interface BoxHeld {
	owner: string
	words: string
	/** Its files, as one string; none while they are read or added, so nothing is known of them. */
	files?: string
	/** How often it was edited, where the same words written anew are not what Enter was pressed on. */
	edits?: number
}

/**
 * The model a "/model <name>" line names, as a kept press waits for it: `asked` while the name is
 * being looked up, then the model found, until that is the one chosen.
 */
export type AwaitedModel = 'asked' | { provider: string; model: string }

/** A press on Enter that waits for the box: what it was pressed on, and how that was to go. */
export interface HeldPress extends BoxHeld {
	delivery: 'current' | 'queue'
	/** The model, mode and place as they were, for a press that waits for files. */
	choices?: string
	/** A reply was running: a Stop or a failure of it drops the press. */
	running?: boolean
	/** On the start screen: the person stays there. */
	stay?: boolean
	/** Pressed while the picked conversation was still being read: it waits for the read. */
	reading?: boolean
	/** Pressed in a new conversation whose place was not ready: the worktree asked for then. */
	place?: { worktree: string }
	/** Files dropped before Enter are being put in: they belong to it. */
	adding?: boolean
	/** Pressed while a "/model <name>" was looked up: it goes to that model. */
	named?: AwaitedModel
}

/** Whether a kept press still waits for the model it names to be the one a message would go to. */
export function waitsForModel(
	press: Pick<HeldPress, 'named'>,
	chosen: { provider: string; model: string; auto: boolean },
): boolean {
	const { named } = press
	if (named === undefined) return false
	return (
		named === 'asked' ||
		chosen.auto ||
		chosen.provider !== named.provider ||
		chosen.model !== named.model
	)
}

/**
 * Whether Enter on these words runs something: a "!" line, or a "/name" one. A path
 * ("/usr/bin is full") is a message.
 */
export function readsAsCommand(words: string): boolean {
	return /^(?:!|\/[^\s/]+(?:\s|$))/.test(words)
}

/** Whether a box holds something Enter runs; `marked` says it is a command line typed after "!". */
export function runsSomething(box: string, marked: boolean): boolean {
	return marked || readsAsCommand(personWords(box))
}

/** Whether a box still holds exactly what it held at Enter. */
export function boxUnchanged(atEnter: BoxHeld, now: BoxHeld): boolean {
	return (
		now.owner === atEnter.owner &&
		now.words === atEnter.words &&
		(atEnter.edits === undefined || now.edits === atEnter.edits) &&
		(now.files === undefined || atEnter.files === undefined || now.files === atEnter.files)
	)
}

/**
 * The one answer to whether an Enter that waited may be carried out with nobody pressing again: the
 * box holds exactly the words and files it was pressed on, and they are a message. A press that
 * takes the pane elsewhere has ended the wait before this is asked. On a no the words stay in their
 * box, which says that they were not sent.
 */
export function goesByItself(atEnter: BoxHeld, now: BoxHeld & { marked: boolean }): boolean {
	return boxUnchanged(atEnter, now) && !runsSomething(now.words, now.marked)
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
 * An Enter whose box went over to a conversation that came just after the key, with the words it was
 * pressed on: it waits in the box `now` in front, until that conversation is read. Nothing where
 * these are not the words it was pressed on, or where the same box is still in front.
 */
export function pressGoneOver(
	atEnter: BoxHeld,
	how: Pick<HeldPress, 'delivery' | 'stay'>,
	now: BoxHeld,
): HeldPress | undefined {
	if (now.owner === atEnter.owner || now.words !== atEnter.words) return undefined
	if (!atEnter.words.trim() && !atEnter.files) return undefined
	// Its files are named anew where they went.
	return { ...how, ...now, files: undefined, reading: true }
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
	// The files that moved there were the box's own; the host may name them anew.
	return !staying && press?.owner === box ? { ...press, owner: made, files: undefined } : press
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
