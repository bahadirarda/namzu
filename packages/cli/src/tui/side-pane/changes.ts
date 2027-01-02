/**
 * The changes the side pane shows, and reading them again.
 *
 * They are read when the pane shows them, after each step that may have changed the folder, and as
 * a reply ends; never on a key, and not while they are not drawn. One read runs at a time, and the
 * next waits {@link REST} times as long as the last one took, so a slow repository is not read over
 * and over while a reply edits it. What was read last stays on screen until the next answer is here.
 */

import type { DiffSource } from '../diff-body.js'
import {
	PAGER_TOP,
	type PagerBlock,
	type PagerPlace,
	carryPosition,
	pagerBlocks,
} from '../diff-pager.js'
import type { ChangeSet } from '../workspace-diff.js'

/** The pause after a read, in lengths of that read, and the least of it: a burst is one read. */
const REST = 4
const LEAST_REST_MS = 250

/** Which changes there are, and the first of them read. */
export interface OpenedChanges {
	readonly source: DiffSource
	readonly set: ChangeSet
	/** The session's repositories, where there is more to name than the working folder's. */
	readonly repositories?: readonly { readonly name: string }[]
}

export interface PaneChanges {
	readonly open: (signal: AbortSignal) => Promise<OpenedChanges>
	readonly load: (source: DiffSource, signal: AbortSignal) => Promise<ChangeSet>
}

interface ShownChanges {
	readonly set: ChangeSet
	readonly blocks: readonly PagerBlock[]
	at: PagerPlace
}

/** What was read and where the reader is in it; it outlives the view, as the pane may stand aside. */
export interface ChangesReading {
	opened?: {
		readonly source: DiffSource
		readonly repositories?: OpenedChanges['repositories']
	}
	readonly shown: Map<DiffSource, ShownChanges>
}

/** A read that failed, or that got only a part, leaves what was shown whole, and says that it did. */
function orAsBefore(before: ChangeSet | undefined, next: ChangeSet): ChangeSet {
	if (before?.kind !== 'changes' || before.partial) return next
	if (next.kind === 'changes' && !next.partial) return next
	const why = next.kind === 'changes' ? next.problems.join(' ') : next.reason
	return { ...before, problems: [`${why} These are the changes as last read.`] }
}

/** Takes an answer in, the reader staying at what they were reading. */
export function takeChanges(reading: ChangesReading, source: DiffSource, answer: ChangeSet): void {
	const before = reading.shown.get(source)
	const set = orAsBefore(before?.set, answer)
	const blocks = pagerBlocks(set, { list: true })
	const at = before ? carryPosition(before.blocks, before.at, blocks) : PAGER_TOP
	reading.shown.set(source, { set, blocks, at })
}

export interface ChangesFollower {
	/** The folder may have changed. */
	readonly changed: () => void
	/** Reads now, for other changes than the ones being read. */
	readonly now: () => void
	readonly stop: () => void
}

/** Reads the changes now and again as told, and tells `show` after each answer. */
export function followChanges(
	changes: PaneChanges,
	reading: ChangesReading,
	show: () => void,
): ChangesFollower {
	let running: AbortController | undefined
	let resting: ReturnType<typeof setTimeout> | undefined
	let again = false

	const read = async (signal: AbortSignal): Promise<[DiffSource, ChangeSet]> => {
		const source = reading.opened?.source
		try {
			if (source !== undefined) return [source, await changes.load(source, signal)]
			const { set, ...opened } = await changes.open(signal)
			if (!signal.aborted) reading.opened = opened
			return [opened.source, set]
		} catch (error) {
			const why = error instanceof Error ? ` ${error.message}` : ''
			return [source ?? 'tree', { kind: 'unavailable', reason: `Could not be read.${why}` }]
		}
	}
	const now = (): void => {
		running?.abort()
		clearTimeout(resting)
		resting = undefined
		again = false
		const mine = new AbortController()
		running = mine
		const began = Date.now()
		void read(mine.signal).then(([source, set]) => {
			if (running !== mine) return
			running = undefined
			reading.opened ??= { source }
			takeChanges(reading, source, set)
			resting = setTimeout(
				() => {
					resting = undefined
					if (again) now()
				},
				Math.max(LEAST_REST_MS, (Date.now() - began) * REST),
			)
			show()
		})
	}
	now()
	return {
		changed: () => {
			if (running || resting) again = true
			else now()
		},
		now,
		stop: () => {
			running?.abort()
			running = undefined
			clearTimeout(resting)
			again = false
		},
	}
}
