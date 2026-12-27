import {
	type OutputCardKind,
	extensionOf,
	isMadeFileKind,
	isTextOutput,
	mayOpenWithSystem,
	outputCardKind,
	outputKindWord,
} from '../shared/output-files.js'
import type { ThreadState } from '../shared/projection.js'
import type { SessionOutputDetail } from '../shared/protocol.js'
import { citedPlace, outputLinkPath } from './file-panel/project-refs.js'
import type { OutputFile } from './outputs-model.js'
import { baseName } from './turn-changes.js'

/**
 * The cards at the end of a reply. A file has one for two reasons only: the agent handed it over
 * with `present_file`, or the reply links to a result file the conversation made (a page, a
 * document, a picture, a sheet or slides). A path only written in the text is a link in the text,
 * and every other file shows as a step of the work and in the Outputs list.
 */

export interface OutputCard {
	/** Stable for the reply: the turn and the path. */
	key: string
	path: string
	/** The file's name as it is on disk. */
	name: string
	/** The name as a card says it. */
	title: string
	kind: OutputCardKind
	/** `gone`: the file is no longer there. */
	state: 'done' | 'gone'
	/** "Document · PDF", or why the file is not there. */
	kindLine: string
	/** Opens beside the conversation. */
	canOpen: boolean
	canOpenInBrowser: boolean
	canOpenWithSystem: boolean
	canCopy: boolean
	canSave: boolean
	/** The file's folder opens in the system's file manager. */
	canShowInFolder: boolean
	/** The file is a picture the agent made; the prompt it was made from. The card shows the picture itself. */
	generated?: { prompt: string }
}

/** Generated pictures beyond this many are folded behind "Show N more". */
export const CARDS_SHOWN = 3

/** Characters that draw nothing or turn the reading order round. */
const UNSEEN = /[\p{Cc}\p{Cf}]/gu

/**
 * A file name as a title: no extension, spaces for `_` and `-`, a capital first letter. A name
 * holding characters that could make it read as another one is left as it is, without them.
 */
export function cardTitle(name: string): string {
	const seen = name.replace(UNSEEN, '')
	if (seen !== name) return seen
	const dot = name.lastIndexOf('.')
	const stem = (dot > 0 ? name.slice(0, dot) : name)
		.replace(/[_-]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	if (!stem) return name
	// A first word that has its own capitals is a name, and keeps them.
	if (/^\S+?\p{Lu}/u.test(stem)) return stem
	return stem.charAt(0).toLocaleUpperCase() + stem.slice(1)
}

export function cardKindLine(path: string): string {
	const ext = extensionOf(path)
	return [outputKindWord(outputCardKind(path)), ext.length <= 5 ? ext.toUpperCase() : '']
		.filter(Boolean)
		.join(' · ')
}

/** A card for one file, as the host last found it. */
function fileCard(
	turn: number,
	path: string,
	detail: SessionOutputDetail | undefined,
	generated?: { prompt: string },
	named?: string,
): OutputCard {
	const gone = detail?.missing === true
	const name = named ?? baseName(path)
	return {
		key: `${turn}:${path}`,
		path,
		name,
		title: cardTitle(name),
		kind: outputCardKind(path),
		state: gone ? 'gone' : 'done',
		kindLine: gone ? 'No longer in the folder' : cardKindLine(path),
		canOpen: !gone,
		canOpenInBrowser: !gone && /\.html?$/i.test(path),
		canOpenWithSystem: !gone && mayOpenWithSystem(path),
		// A picture the agent made is copied as a picture; other files copy their text.
		canCopy: !gone && (generated !== undefined || isTextOutput(path)),
		canSave: !gone,
		canShowInFolder: !gone,
		...(generated ? { generated } : {}),
	}
}

/** A file a reply shows as a card, before the host has said whether it is still there. */
export interface ReplyFile {
	path: string
	generated?: { prompt: string }
	/** What the card calls it, where the file is named by nothing a person would read. */
	name?: string
}

type Reply = Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'undo'>

/** A turn that was put back has no cards. */
const putBack = (thread: Pick<Reply, 'turns' | 'undo'>, turn: number): boolean => {
	const turnId = thread.turns[turn]?.turnId
	return turnId ? thread.undo?.[turnId]?.status === 'undone' : false
}

/** A made picture is saved under its call's id, with a number where that name was taken. */
function namedByCall(path: string, callId: string): boolean {
	const stem = baseName(path).replace(/\.[^.]*$/, '')
	const own = callId.replace(/[^A-Za-z0-9_-]/g, '_')
	return stem === own || (stem.startsWith(`${own}-`) && /^\d+$/.test(stem.slice(own.length + 1)))
}

function generatedName(path: string, number?: number): string {
	const extension = /\.[^./\\]*$/.exec(path)?.[0] ?? ''
	return `Generated image${number === undefined ? '' : ` ${number}`}${extension}`
}

/**
 * The files the agent handed over in one reply, in the order it handed them. A reply can span more
 * than one turn: a turn started by background work ending belongs to the reply it follows.
 */
export function sharedFilesOf(
	thread: Reply,
	turns: readonly number[],
	keyOf: (path: string) => string = (path) => path,
): ReplyFile[] {
	const wanted = new Set(turns.filter((turn) => !putBack(thread, turn)))
	const out = new Map<string, ReplyFile>()
	let named = 0
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool' || !wanted.has(entry.turn)) continue
		const tool = thread.tools[entry.id]
		if (!tool || tool.status !== 'completed' || tool.facts?.kind !== 'shared') continue
		for (const file of tool.facts.files) {
			const key = keyOf(file.path)
			if (out.has(key)) continue
			const readable =
				tool.facts.generatedImage && namedByCall(file.path, tool.toolCallId)
					? generatedName(file.path, ++named)
					: undefined
			out.set(key, {
				path: file.path,
				...(tool.facts.generatedImage ? { generated: tool.facts.generatedImage } : {}),
				...(readable ? { name: readable } : {}),
			})
		}
	}
	const files = [...out.values()]
	// One picture needs no number.
	if (named === 1)
		return files.map((file) => (file.name ? { ...file, name: generatedName(file.path) } : file))
	return files
}

/** How a reply's links are matched to the conversation's outputs. */
export interface OutputMatch {
	/** One name for one file, however a path to it was written (see `outputKey`). */
	keyOf: (path: string) => string
	/** The last turn of the reply, as the outputs number turns: a file made later is not meant. */
	upTo: number
}

/**
 * The result files the conversation made that a reply's links name, in the order the links stand. A
 * link that names any other file, or one made after the reply ended, makes no card.
 */
export function linkedOutputs(
	outputs: readonly OutputFile[],
	links: readonly string[],
	match: OutputMatch,
): OutputFile[] {
	if (links.length === 0) return []
	const results = new Map<string, OutputFile>()
	for (const file of outputs)
		if (file.created && file.since <= match.upTo && isMadeFileKind(file.path))
			results.set(match.keyOf(file.path), file)
	const found: OutputFile[] = []
	for (const link of links) {
		const written = citedPlace(link).path
		const file = results.get(match.keyOf(outputLinkPath(written) ?? written))
		if (file && !found.includes(file)) found.push(file)
	}
	return found
}

/** The files of one reply: what it handed over, then what its links name besides, each file once. */
export function replyFiles(
	thread: Reply,
	turns: readonly number[],
	outputs: readonly OutputFile[],
	links: readonly string[],
	match: OutputMatch,
): ReplyFile[] {
	if (turns.every((turn) => putBack(thread, turn))) return []
	const files = sharedFilesOf(thread, turns, match.keyOf)
	const seen = new Set(files.map((file) => match.keyOf(file.path)))
	for (const file of linkedOutputs(outputs, links, match))
		if (!seen.has(match.keyOf(file.path))) files.push({ path: file.path })
	return files
}

/** The cards of one reply's files, with what the host last found for each. */
export function outputCards(
	turn: number,
	files: readonly ReplyFile[],
	details: ReadonlyMap<string, SessionOutputDetail>,
): OutputCard[] {
	return files.map((file) =>
		fileCard(turn, file.path, details.get(file.path), file.generated, file.name),
	)
}

export interface OutputGroupView {
	/** "1 output", "3 outputs". */
	label: string
	rows: OutputCard[]
	hidden: number
}

/** The picture cards that show now, and how many wait behind "Show N more". */
export function outputGroupView(cards: readonly OutputCard[], expanded: boolean): OutputGroupView {
	const shown = expanded ? [...cards] : cards.slice(0, CARDS_SHOWN)
	return {
		label: cards.length === 1 ? '1 output' : `${cards.length} outputs`,
		rows: shown,
		hidden: cards.length - shown.length,
	}
}

/** The accessible name of a card: what it is and what pressing it does. */
export function cardAccessibleName(card: OutputCard): string {
	return card.canOpen
		? `${card.name}, ${card.kindLine}. Open beside the conversation.`
		: `${card.name}, Unavailable. ${card.kindLine}`
}
