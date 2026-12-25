import type { ThreadState } from '../shared/projection.js'
import { type DiffReceipt, canonicalPaths, changeTotals, receiptOf } from './changes-totals.js'
import { type UndoCardView, undoCardView } from './undo-model.js'

export interface TurnChangeFile {
	/** The name a person recognises; the full path stays available for the tooltip. */
	name: string
	path: string
	added: number
	removed: number
	/** The diff carries only part of the file's lines; the counts are still the whole. */
	cut: boolean
	receiptIds: string[]
	/** The turn made this file: its first receipt had nothing before it. */
	created: boolean
}
export interface TurnChanges {
	turn: number
	files: TurnChangeFile[]
	added: number
	removed: number
	cut: boolean
	/** Every completed diff receipt of the turn, in the order the work happened. */
	receiptIds: string[]
	/** What the turn did to its files, for the card's title. */
	verb: 'Created' | 'Edited' | 'Changed'
}

export function baseName(path: string): string {
	const trimmed = path.replace(/[\\/]+$/, '')
	return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || trimmed
}

type Work = Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'messages'>

/**
 * Whether an edit made its file. A write says what it did; anything else is read from its sides,
 * where nothing before and something after means a new file.
 */
function createdBy(tool: ThreadState['tools'][string], receipt: DiffReceipt): boolean {
	const operation = tool.facts?.kind === 'write' ? tool.facts.operation : undefined
	if (operation && operation !== 'wrote') return operation === 'created'
	return !receipt.before && Boolean(receipt.after)
}

/**
 * The conversation's messages and tool calls with the earlier pages that have been loaded put
 * before them, so what changed there is counted, reviewed and undone like the rest. The
 * conversation's own turn numbers stay; earlier turns are numbered below zero.
 */
export function joinedWork(pages: readonly Work[], own: Work): Work {
	// Only these four: the caller lays them over the thread, whose other parts have moved on.
	if (pages.length === 0)
		return { timeline: own.timeline, tools: own.tools, turns: own.turns, messages: own.messages }
	// A turn cut by a page boundary is one turn: the journal's id says so.
	const ownTurns = new Map(
		Object.entries(own.turns).flatMap(([turn, state]) =>
			state.turnId ? [[state.turnId, Number(turn)] as const] : [],
		),
	)
	const keyOf = (page: number, turn: number) =>
		pages[page]?.turns[turn]?.turnId ?? `${page}:${turn}`
	const older = [
		...new Set(
			pages.flatMap((page, index) =>
				page.timeline.map((entry) => keyOf(index, entry.turn)).filter((key) => !ownTurns.has(key)),
			),
		),
	]
	const numbers = new Map(older.map((key, index) => [key, index - older.length]))
	const tools = { ...own.tools }
	const turns = { ...own.turns }
	const messages = [...own.messages]
	const timeline: Work['timeline'] = []
	for (const [index, page] of pages.entries()) {
		for (const entry of page.timeline) {
			const key = keyOf(index, entry.turn)
			const turn = ownTurns.get(key) ?? (numbers.get(key) as number)
			const state = page.turns[entry.turn]
			if (state && !turns[turn]) turns[turn] = state
			if (entry.kind === 'tool') {
				const tool = page.tools[entry.id]
				if (!tool) continue
				const id = Object.hasOwn(own.tools, entry.id) ? `${index}:${entry.id}` : entry.id
				tools[id] = tool
				timeline.push({ kind: 'tool', id, turn })
			} else if (entry.kind === 'message') {
				const message = page.messages[entry.index]
				if (!message) continue
				timeline.push({ kind: 'message', index: messages.length, turn })
				messages.push(message)
			}
		}
	}
	return { timeline: [...timeline, ...own.timeline], tools, turns, messages }
}

/**
 * Completed edits grouped by the turn whose timeline entry carries the receipt, so restored
 * history and live work group the same way. A file whose edits cancel out is left out; a turn
 * with nothing left has no entry.
 */
export function turnChanges(
	thread: Pick<ThreadState, 'timeline' | 'tools'>,
): Map<number, TurnChanges> {
	const byTurn = new Map<number, Map<string, { path: string; ids: string[]; created: boolean }>>()
	let anonymous = 0
	const canonical = canonicalPaths(
		thread.timeline.flatMap((entry) => {
			const tool = entry.kind === 'tool' ? thread.tools[entry.id] : undefined
			const receipt = tool?.status === 'completed' ? receiptOf(tool) : undefined
			return receipt?.path ? [receipt.path] : []
		}),
	)
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		const receipt = tool?.status === 'completed' ? receiptOf(tool) : undefined
		if (!tool || !receipt) continue
		const path = canonical(receipt.path ?? '') || receipt.label || ''
		const key = path || `receipt:${anonymous++}`
		const files = byTurn.get(entry.turn) ?? new Map()
		const file = files.get(key) ?? {
			path,
			ids: [],
			created: createdBy(tool, receipt),
		}
		file.ids.push(entry.id)
		files.set(key, file)
		byTurn.set(entry.turn, files)
	}
	const result = new Map<number, TurnChanges>()
	for (const [turn, grouped] of byTurn) {
		const files: TurnChangeFile[] = []
		for (const { path, ids, created } of grouped.values()) {
			const tools = ids.map((id) => thread.tools[id])
			const totals = changeTotals(
				tools.flatMap((tool): DiffReceipt[] => {
					const receipt = tool && receiptOf(tool)
					return receipt ? [receipt] : []
				}),
			)
			if (totals.files === 0) continue
			files.push({
				name: path ? baseName(path) : 'File',
				path: path || 'File',
				added: totals.added,
				removed: totals.removed,
				cut: totals.cut,
				receiptIds: ids,
				created,
			})
		}
		if (!files.length) continue
		const made = files.filter((file) => file.created).length
		result.set(turn, {
			turn,
			verb: made === files.length ? 'Created' : made === 0 ? 'Edited' : 'Changed',
			files,
			added: files.reduce((sum, file) => sum + file.added, 0),
			removed: files.reduce((sum, file) => sum + file.removed, 0),
			cut: files.some((file) => file.cut),
			receiptIds: files.flatMap((file) => file.receiptIds),
		})
	}
	return result
}

/**
 * The edits of replies that Undo put fully back. They are not on disk any more, so the
 * conversation's counts and its diff leave them out; a partly undone reply stays.
 */
export function undoneEdits(
	thread: Pick<ThreadState, 'timeline' | 'turns' | 'undo'>,
): ReadonlySet<string> {
	const ids = new Set<string>()
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool') continue
		const turnId = thread.turns[entry.turn]?.turnId
		if (turnId && thread.undo?.[turnId]?.status === 'undone') ids.add(entry.id)
	}
	return ids
}

/**
 * Joins a card to the journal turn that made its edits and reads that turn's undo state.
 * A turn without an id (still streaming, or restored without work) offers no undo.
 */
export function turnUndo(
	thread: Pick<ThreadState, 'turns' | 'undo' | 'running'>,
	turn: number,
	onUndoTurn: ((turnId: string) => void) | undefined,
	kept?: Record<string, number>,
	onRedoTurn?: (turnId: string) => void,
): { undo?: UndoCardView; onUndo?: () => void; onRedo?: () => void } {
	const turnId = thread.turns[turn]?.turnId
	if (!onUndoTurn || !turnId) return {}
	const row = thread.undo?.[turnId]
	const undo = undoCardView(row, { busy: thread.running, kept: kept?.[turnId] })
	return undo
		? {
				undo,
				onUndo: () => onUndoTurn(turnId),
				...((undo.kind === 'undone' || undo.kind === 'partial') &&
				row?.redoAvailable &&
				onRedoTurn &&
				!thread.running
					? { onRedo: () => onRedoTurn(turnId) }
					: {}),
			}
		: {}
}
