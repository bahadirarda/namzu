import { formatSize } from '../shared/format-size.js'
import {
	PROJECT_FILE_LARGE_BYTES,
	type ProjectFileEntry,
	type ProjectFilesAddResult,
	type ProjectStorageView,
} from '../shared/project-files-protocol.js'

/** What the Context tab of a project made without a folder says. Kept here so it is data a test can read. */
export const FILES_EMPTY_TITLE = 'Drag files in'
export const FILES_EMPTY_TEXT =
	'Files kept here are used in every thread of this project. Folders work too.'
export const INSTRUCTIONS_EMPTY_TEXT = 'Tell Namzu how to work in this project'
export const INSTRUCTIONS_LIMIT_WORDS = 'The instructions can be 16,000 characters at most.'

export interface FileRow {
	entry: ProjectFileEntry
	depth: number
	/** Folder rows: whether its children are listed under it. */
	open: boolean
	/** Search results: the folder the match sits in, shown beside its name. */
	where?: string
}

const parentOf = (path: string): string => {
	const cut = path.lastIndexOf('/')
	return cut < 0 ? '' : path.slice(0, cut)
}

/** Folders first, then files, each by name. */
function orderedChildren(entries: readonly ProjectFileEntry[]): Map<string, ProjectFileEntry[]> {
	const children = new Map<string, ProjectFileEntry[]>()
	for (const entry of entries) {
		const parent = parentOf(entry.path)
		const list = children.get(parent)
		if (list) list.push(entry)
		else children.set(parent, [entry])
	}
	for (const list of children.values())
		list.sort(
			(a, b) =>
				(a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1) ||
				a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }),
		)
	return children
}

/**
 * The rows the list shows. With no search: the tree, a folder's children only while it is open.
 * With a search: every file or folder whose name holds the words, flat, with the folder it is in.
 */
export function visibleRows(
	entries: readonly ProjectFileEntry[],
	open: ReadonlySet<string>,
	query: string,
): FileRow[] {
	const words = query.trim().toLowerCase()
	if (words !== '')
		return entries
			.filter((entry) => entry.name.toLowerCase().includes(words))
			.sort(
				(a, b) =>
					(a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1) ||
					a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true }),
			)
			.map((entry) => {
				const where = parentOf(entry.path)
				return { entry, depth: 0, open: false, ...(where ? { where } : {}) }
			})
	const children = orderedChildren(entries)
	const rows: FileRow[] = []
	const walk = (parent: string, depth: number) => {
		for (const entry of children.get(parent) ?? []) {
			const isOpen = entry.kind === 'folder' && open.has(entry.path)
			rows.push({ entry, depth, open: isOpen })
			if (isOpen) walk(entry.path, depth + 1)
		}
	}
	walk('', 0)
	return rows
}

/** "2.1 MB used · 412 GB free"; a walk cut short says "at least"; no free figure leaves it out. */
export function storageLine(view: ProjectStorageView | undefined): string {
	if (!view) return 'Reading…'
	const text = view.capped
		? `At least ${formatSize(view.usedBytes)} used`
		: `${formatSize(view.usedBytes)} used`
	return view.freeBytes === undefined ? text : `${text} · ${formatSize(view.freeBytes)} free`
}

/** How much of the bar is filled: what the files use over what they use plus what is free. */
export function storageFill(view: ProjectStorageView | undefined): number {
	if (!view || view.freeBytes === undefined) return 0
	const total = view.usedBytes + view.freeBytes
	if (total <= 0 || view.usedBytes <= 0) return 0
	return Math.min(1, Math.max(0.01, view.usedBytes / total))
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What to say after a copy: the good news (when there is any) and each refusal in its own words. */
export function addOutcomeWords(result: ProjectFilesAddResult): {
	done: string | undefined
	problems: string[]
} {
	const problems = result.refused.map((item) => item.reason)
	if (result.added.length === 0) return { done: undefined, problems }
	const first = result.added[0] as string
	const done =
		result.added.length === 1
			? `Added ${first}.`
			: `Added ${plural(result.added.length, 'item', 'items')}.`
	return { done, problems }
}

/** The words of the question for large files. */
export function largeAskCopy(large: { name: string; bytes: number }[]) {
	const first = large[0]
	return {
		title: large.length === 1 ? 'Copy a large file?' : 'Copy large files?',
		description:
			large.length === 1 && first
				? `${first.name} is ${formatSize(first.bytes)}. Copying it uses that much space in this project.`
				: `${large.length} files are over ${formatSize(PROJECT_FILE_LARGE_BYTES)}. Copying them uses the space they take.`,
		confirm: 'Copy',
		cancel: 'Cancel',
	}
}

export function deleteCopy(name: string, folder: boolean) {
	return {
		title: `Move “${name}” to the trash?`,
		description: folder
			? 'The folder and what is in it go to the trash. You can bring them back from there.'
			: 'The file goes to the trash. You can bring it back from there.',
		confirm: 'Move to trash',
		cancel: 'Cancel',
	}
}

/** The first lines of the instructions, as the card shows them. */
export function instructionsPreview(text: string, lines = 3): string {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, lines)
		.join('\n')
}

/** What kind of project's Context tab is shown. Only a project (not folder work) keeps files. */
export function keepsFiles(project: { kind?: 'folder' | 'project' }): boolean {
	return project.kind === 'project'
}

/** How long a note about the last action stays on screen before it goes away by itself. */
export const NOTICE_MS = 6000

/** Calls `clear` once after NOTICE_MS; the returned function cancels it (a newer note or a closed panel). */
export function startNoticeTimer(clear: () => void): () => void {
	const timer = setTimeout(clear, NOTICE_MS)
	return () => clearTimeout(timer)
}
