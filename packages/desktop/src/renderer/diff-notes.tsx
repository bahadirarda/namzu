/**
 * Notes that sit under a line of a diff and are not the person's own comment: a review thread from
 * the pull request, a finding of a review. Each source adds a group, and each group has a bar above
 * the diff that steps through its notes.
 */
import { type ReactNode, createContext, useContext, useMemo, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from './icons.js'
import './diff-notes.css'

export interface DiffNote {
	key: string
	path: string
	side: 'old' | 'new'
	line: number
	/** Whether a comparison, as `comparisonOf` names it, shows what the note is about. */
	shows: (comparison: string, defaultBranch?: string | null) => boolean
	/** Dealt with: still drawn, and no longer stepped to. */
	settled?: boolean
	render: () => ReactNode
}

export interface DiffNoteGroup {
	id: string
	notes: readonly DiffNote[]
	/** What the bar says: of `count` notes, which one is at hand once one was stepped to. */
	says: (count: number, at: number | undefined) => string
	previous: string
	next: string
	/** What the bar offers beside the arrows. */
	actions?: ReactNode
}

const NO_NOTES: readonly DiffNoteGroup[] = []
const DiffNotes = createContext<readonly DiffNoteGroup[]>(NO_NOTES)

/** The branch "All" compares with, for the notes that are only about some comparisons. */
export const NotesDefaultBranch = createContext<string | null>(null)

/** Adds one group to whatever the diffs below already show. */
export function DiffNotesProvider({
	group,
	children,
}: {
	group: DiffNoteGroup | undefined
	children: ReactNode
}) {
	const outer = useContext(DiffNotes)
	const groups = useMemo(() => (group ? [...outer, group] : outer), [outer, group])
	return <DiffNotes.Provider value={groups}>{children}</DiffNotes.Provider>
}

/** `shown` false: the diffs below are of another repository, whose files only share names. */
export function DiffNotesShown({ shown, children }: { shown: boolean; children: ReactNode }) {
	const outer = useContext(DiffNotes)
	return <DiffNotes.Provider value={shown ? outer : NO_NOTES}>{children}</DiffNotes.Provider>
}

/** The notes of one file's diff, as the viewer takes them. */
export function useFileNotes(path: string, comparison: string, edit: number | undefined) {
	const groups = useContext(DiffNotes)
	const defaultBranch = useContext(NotesDefaultBranch)
	// The lines of one edit of several are counted from that edit, not from the file.
	const notes =
		edit === undefined
			? groups.flatMap((group) =>
					group.notes.filter((note) => note.path === path && note.shows(comparison, defaultBranch)),
				)
			: []
	return {
		notes,
		/** Changes only when a note is added, removed or moved. */
		lines: notes.map((note) => `${note.key}@${note.side}:${note.line}`).join('\n'),
		render: (key: string) => notes.find((note) => note.key === key)?.render() ?? null,
	}
}

function showNote(root: HTMLElement | null, key: string): boolean {
	const found = Array.from(root?.querySelectorAll<HTMLElement>('[data-diff-note]') ?? []).find(
		(node) => node.dataset.diffNote === key,
	)
	found?.scrollIntoView({ block: 'center', inline: 'nearest' })
	return Boolean(found)
}

/** Waits for the file to open and its lines to be drawn. */
function awaitNote(root: HTMLElement | null, key: string, tries = 40) {
	requestAnimationFrame(() => {
		if (!showNote(root, key) && tries > 0) awaitNote(root, key, tries - 1)
	})
}

function Bar({
	group,
	paths,
	comparisonFor,
	open,
	root,
}: {
	group: DiffNoteGroup
	paths: readonly string[]
	comparisonFor: (path: string) => string
	open: (path: string) => void
	root: () => HTMLElement | null
}) {
	const [at, setAt] = useState<string>()
	const defaultBranch = useContext(NotesDefaultBranch)
	// In the order the files are listed, and down each file.
	const shown = paths.flatMap((path) =>
		group.notes
			.filter((note) => note.path === path && note.shows(comparisonFor(path), defaultBranch))
			.sort((a, b) => a.line - b.line),
	)
	if (!shown.length) return null
	const steps = shown.filter((note) => !note.settled)
	const index = steps.findIndex((note) => note.key === at)
	const step = (by: 1 | -1) => {
		const next =
			index < 0 ? (by > 0 ? 0 : steps.length - 1) : (index + by + steps.length) % steps.length
		const note = steps[next] as DiffNote
		setAt(note.key)
		// A note already drawn is scrolled to; opening its file would jump back to the file's top.
		if (showNote(root(), note.key)) return
		open(note.path)
		awaitNote(root(), note.key)
	}
	return (
		<div className="changes-write-bar diff-notes-bar" data-notes={group.id}>
			<span>{group.says(steps.length, index < 0 ? undefined : index + 1)}</span>
			{steps.length > 1 && (
				<button
					type="button"
					className="changes-gate-button"
					aria-label={group.previous}
					title={group.previous}
					onClick={() => step(-1)}
				>
					<ChevronUpIcon aria-hidden="true" />
				</button>
			)}
			{steps.length > 0 && (
				<button
					type="button"
					className="changes-gate-button"
					aria-label={group.next}
					title={group.next}
					onClick={() => step(1)}
				>
					<ChevronDownIcon aria-hidden="true" />
				</button>
			)}
			{group.actions}
		</div>
	)
}

/** One bar for each group that has a note on a listed file. */
export function DiffNotesBars(props: {
	paths: readonly string[]
	comparisonFor: (path: string) => string
	/** Opens the file and brings it into view. */
	open: (path: string) => void
	root: () => HTMLElement | null
}) {
	const groups = useContext(DiffNotes)
	return (
		<>
			{groups.map((group) => (
				<Bar key={group.id} group={group} {...props} />
			))}
		</>
	)
}
