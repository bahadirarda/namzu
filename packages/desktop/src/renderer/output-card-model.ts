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
): OutputCard {
	const gone = detail?.missing === true
	const name = baseName(path)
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

/** The files the agent handed over in one reply, in the order it handed them. */
export function sharedFilesOf(
	thread: Pick<ThreadState, 'timeline' | 'tools'>,
	turn: number,
): { path: string; generated?: { prompt: string } }[] {
	const out: { path: string; generated?: { prompt: string } }[] = []
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool' || entry.turn !== turn) continue
		const tool = thread.tools[entry.id]
		if (!tool || tool.status !== 'completed' || tool.facts?.kind !== 'shared') continue
		for (const file of tool.facts.files) {
			if (out.some((seen) => seen.path === file.path)) continue
			out.push({
				path: file.path,
				...(tool.facts.generatedImage ? { generated: tool.facts.generatedImage } : {}),
			})
		}
	}
	return out
}

const flat = (path: string): string => path.replace(/\\/g, '/').replace(/^\.\//, '')

/**
 * The files a reply's links name among those the conversation made as results, in the order the
 * links stand. A link that names any other file makes no card.
 */
export function linkedOutputs(
	outputs: readonly OutputFile[],
	links: readonly string[],
): OutputFile[] {
	const results = outputs.filter((file) => file.created && isMadeFileKind(file.path))
	const found: OutputFile[] = []
	for (const link of links) {
		const whole = outputLinkPath(citedPlace(link).path)
		const wanted = flat(whole ?? citedPlace(link).path)
		const file = results.find((output) => {
			const path = flat(output.path)
			return path === wanted || (!whole && path.endsWith(`/${wanted}`))
		})
		if (file && !found.includes(file)) found.push(file)
	}
	return found
}

/**
 * The cards of one reply: what it handed over, then what its links name besides, each file once.
 * A reply that was put back has none.
 */
export function turnOutputCards(
	thread: Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'undo'>,
	turn: number,
	outputs: readonly OutputFile[],
	links: readonly string[],
	details: ReadonlyMap<string, SessionOutputDetail>,
): OutputCard[] {
	const turnId = thread.turns[turn]?.turnId
	if (turnId && thread.undo?.[turnId]?.status === 'undone') return []
	const cards = sharedFilesOf(thread, turn).map((file) =>
		fileCard(turn, file.path, details.get(file.path), file.generated),
	)
	for (const file of linkedOutputs(outputs, links)) {
		const path = flat(file.path)
		if (
			cards.some((card) => flat(card.path).endsWith(path) || path.endsWith(`/${flat(card.path)}`))
		)
			continue
		cards.push(fileCard(turn, file.path, details.get(file.path)))
	}
	return cards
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
