/**
 * Whether a box holds a command typed after "!". The mark is kept apart from the words, under the
 * box's owner, so every road that fills, moves or rewrites a box decides it too: the words alone
 * never say it.
 */
import { joinComposed } from '../shared/composed-message.js'
import { readShellRecord, shellLine } from '../shared/shell-record.js'
import { shellDraftKey } from '../shared/state-registry.js'
import { readReferenceDraft } from './line-reference.js'
import { ViewStateStorage, viewState } from './view-state.js'

export { shellDraftKey }

type Marks = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** What a box that only waits for another one is called by: this window's alone, and never saved. */
export const AHEAD_BOX = 'typed-ahead:'
const aheadMarks = new ViewStateStorage()

/** Where the mark of a box is kept. */
export const marksOf = (owner: string): ViewStateStorage =>
	owner.startsWith(AHEAD_BOX) ? aheadMarks : viewState

export const holdsCommand = (marks: Marks, owner: string): boolean =>
	marks.getItem(shellDraftKey(owner)) === '1'

export function markCommand(marks: Marks, owner: string, on: boolean): void {
	if (on) marks.setItem(shellDraftKey(owner), '1')
	else marks.removeItem(shellDraftKey(owner))
}

/**
 * The words of the person's own in a box, which are all a command line runs. What is quoted or named
 * beside them is never part of a command: it waits for the next message.
 */
export const personWords = (box: string): string => readReferenceDraft(box).text

export interface BoxText {
	words: string
	/** The box is a command line. */
	shell: boolean
}

/**
 * A box once `text` is put in it, `ahead` of what it held or `behind` it. A command's record goes in
 * as the command, on a command line, where the box has no words of the person's. Anything joined with
 * words is a message, so nothing that was not written as a command is run.
 */
export function boxWith(held: string, text: string, place: 'ahead' | 'behind'): BoxText {
	const record = readShellRecord(text)
	const alone = !held || held === text
	const shell = record !== undefined && (alone || !personWords(held).trim())
	const words = record ? (shell ? record.command : shellLine(text)) : text
	if (alone) return { words, shell }
	return {
		words: place === 'ahead' ? joinComposed(words, held) : joinComposed(held, words),
		shell,
	}
}

/**
 * Whether the box that takes another one's words is a command line: the command keeps its mark where
 * the other box has no words of its own, and words that meet other words are a message.
 */
export function shellAfterMove(
	from: { box: string; shell: boolean },
	to: { box: string; shell: boolean },
): boolean {
	const moved = personWords(from.box).trim()
	const there = personWords(to.box).trim()
	if (moved) return from.shell && (!there || there === moved)
	// Nothing written moves: what is there stays what it was, and a bare "!" goes to an empty box.
	return to.shell || (from.shell && !there)
}
