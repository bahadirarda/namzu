import { type OutputCardKind, inTemporaryFolder, outputCardKind } from '../shared/output-files.js'
import { outputKey } from '../shared/output-path.js'
import type { ThreadState } from '../shared/projection.js'
import { baseName, turnChanges } from './turn-changes.js'

/**
 * The files a conversation's turns wrote, for the Outputs pane. They come from the same edit
 * receipts the Changes panel and the reply's change card use, so the three always agree on what
 * was written. A file whose turn was undone is no longer an output.
 */

/** How the pane shows a file. */
export type PreviewKind = 'html' | 'markdown' | 'image' | 'code'

export interface OutputFile {
	/** The path as the receipts name it; the host decides whether it may be read. */
	path: string
	name: string
	/** The folder the file sits in, shortened, for the row's tag; empty at the top. */
	folder: string
	kind: PreviewKind
	/** The turn that wrote it last. */
	turn: number
	/** The turn it first became an output; a reply that ended before that cannot have meant it. */
	since: number
	/** Receipts so far: grows when the file is written again, so a viewer knows to read it again. */
	version: number
	/** The conversation made the file, as opposed to editing or only handing over one that was there. */
	created: boolean
	/** What a person calls it: a page, a document, a picture. */
	cardKind: OutputCardKind
	/** A command or a tool made it, so no edit receipt names it. */
	made?: true
	/** It sits in a temporary folder that goes with the session; a copy can be saved. */
	temporary?: true
	/** It was handed over with present_file, or is a picture the agent generated. */
	shared?: true
	/** How often present_file has handed it over. A generated picture shows in the reply itself. */
	handed?: number
	/** Where its last handover stands in the timeline, so files handed over together keep their order. */
	handedAt?: number
}

/** A result file the host found a turn made by running something. */
export interface MadeOutput {
	path: string
	turn: number
	/** The first turn that made it, where a later one wrote it again. */
	since?: number
	temporary?: true
}

const HTML = /\.html?$/i
const MARKDOWN = /\.(md|markdown)$/i
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

export const isHtmlPage = (path: string): boolean => HTML.test(path)

export function previewKind(path: string): PreviewKind {
	return isHtmlPage(path)
		? 'html'
		: MARKDOWN.test(path)
			? 'markdown'
			: IMAGE.test(path)
				? 'image'
				: 'code'
}

/** The kinds a reply's link names as a page or document output. */
export const opensByItself = (kind: PreviewKind): boolean =>
	kind === 'html' || kind === 'markdown' || kind === 'image'

/** Kinds the Browser pane shows: a page, and a picture the browser draws as it is. */
export const opensInBrowser = (kind: PreviewKind): boolean => kind === 'html' || kind === 'image'

/** An output the Outputs list sends to the Browser pane: a page, or anything a person calls a picture (an SVG reads as code but is drawn as a picture). */
export const outputOpensInBrowser = (file: Pick<OutputFile, 'kind' | 'cardKind'>): boolean =>
	opensInBrowser(file.kind) || file.cardKind === 'image'

/**
 * The page or document output a link in a reply names. The link is written from the project's
 * folder and the output's path may be the whole path, so a whole-segment ending decides. Source
 * and other files are not found here: they keep opening as files.
 */
export function outputForLink(
	outputs: readonly OutputFile[],
	linkPath: string,
): OutputFile | undefined {
	const wanted = linkPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
	if (!wanted) return undefined
	return outputs.find((output) => {
		if (!opensByItself(output.kind)) return false
		const path = output.path.replace(/\\/g, '/')
		return path === wanted || path.endsWith(`/${wanted}`)
	})
}

function folderOf(path: string): string {
	const parts = path.split(/[\\/]/).filter(Boolean)
	parts.pop()
	if (parts.length === 0) return ''
	// An absolute path says its last two folders, which is what tells two files of one name apart.
	return parts.slice(-2).join('/')
}

/**
 * Every output of the conversation, the most recently written first. `workFolder` and `ownFolder`
 * say which spellings of a path name the same file (see `outputKey`).
 */
export function outputFiles(
	thread: Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'undo'>,
	made: readonly MadeOutput[] = [],
	workFolder?: string,
	ownFolder = false,
): OutputFile[] {
	const keyOf = (path: string) => outputKey(path, workFolder, ownFolder)
	const undoneTurn = (turn: number) => {
		const turnId = thread.turns[turn]?.turnId
		return turnId ? thread.undo?.[turnId]?.status === 'undone' : false
	}
	const byKey = new Map<string, OutputFile>()
	const turns = [...turnChanges(thread).values()].sort((a, b) => a.turn - b.turn)
	for (const changes of turns) {
		const undone = undoneTurn(changes.turn)
		for (const file of changes.files) {
			if (!file.path || file.path === 'File') continue
			const key = keyOf(file.path)
			if (undone) {
				// A turn put fully back removes what it created and restores what it edited.
				byKey.delete(key)
				continue
			}
			const before = byKey.get(key)
			byKey.set(key, {
				path: file.path,
				name: baseName(file.path),
				folder: folderOf(file.path),
				kind: previewKind(file.path),
				turn: changes.turn,
				since: before?.since ?? changes.turn,
				version: (before?.version ?? 0) + file.receiptIds.length,
				created: before?.created ?? file.created,
				cardKind: outputCardKind(file.path),
			})
		}
	}
	// A file a command or a tool made is an output too, unless a receipt already names it or its turn
	// was undone.
	const written = new Set(byKey.keys())
	for (const file of made) {
		if (undoneTurn(file.turn)) continue
		const key = keyOf(file.path)
		if (written.has(key)) continue
		const before = byKey.get(key)
		const since = file.since ?? file.turn
		byKey.set(key, {
			path: file.path,
			name: baseName(file.path),
			folder: folderOf(file.path),
			kind: previewKind(file.path),
			turn: Math.max(before?.turn ?? file.turn, file.turn),
			since: Math.min(before?.since ?? since, since),
			version: (before?.version ?? 0) + 1,
			created: true,
			cardKind: outputCardKind(file.path),
			made: true,
			...(file.temporary && inTemporaryFolder(file.path, workFolder)
				? { temporary: true as const }
				: {}),
		})
	}
	// A file the agent handed over is an output too, wherever it is, unless a source above has it.
	for (const [at, entry] of thread.timeline.entries()) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		if (!tool || tool.status !== 'completed' || tool.facts?.kind !== 'shared') continue
		if (undoneTurn(entry.turn)) continue
		const generated = tool.facts.generatedImage !== undefined
		for (const { path } of tool.facts.files) {
			if (!path) continue
			const key = keyOf(path)
			const before = byKey.get(key)
			const handover = generated ? {} : { handed: (before?.handed ?? 0) + 1, handedAt: at }
			if (before) {
				byKey.set(key, {
					...before,
					...handover,
					since: Math.min(before.since, entry.turn),
					shared: true,
				})
				continue
			}
			byKey.set(key, {
				path,
				name: baseName(path),
				folder: folderOf(path),
				kind: previewKind(path),
				turn: entry.turn,
				since: entry.turn,
				version: 1,
				// Handing a file over does not say the conversation made it.
				created: false,
				cardKind: outputCardKind(path),
				made: true,
				shared: true,
				...handover,
				...(inTemporaryFolder(path, workFolder) ? { temporary: true as const } : {}),
			})
		}
	}
	return [...byKey.values()].sort((a, b) => b.turn - a.turn || a.name.localeCompare(b.name))
}

/** What a turn's own writing opens when it ends: a page, a picture, a PDF. */
const AT_TURN_END = /\.(html?|svg|png|jpe?g|gif|webp|avif|pdf)$/i

/** What one conversation in this window has had a chance to open by itself. */
export interface OpenWatch {
	/** The version of each output before the turn in hand. */
	versions: ReadonlyMap<string, number>
	/** How often each file had been handed over when last looked at. */
	handed: ReadonlyMap<string, number>
	/** The files that did open: each opens by itself once. */
	opened: ReadonlySet<string>
	/** A turn has been seen running since the outputs last stood still. */
	running: boolean
}

const handovers = (outputs: readonly OutputFile[]): ReadonlyMap<string, number> =>
	new Map(outputs.map((file) => [file.path, file.handed ?? 0]))

const standing = (outputs: readonly OutputFile[]): Pick<OpenWatch, 'versions' | 'handed'> => ({
	versions: new Map(outputs.map((file) => [file.path, file.version])),
	handed: handovers(outputs),
})

/**
 * A conversation first seen, or seen again: what it already holds is not news. `opened` is what had
 * opened in it before.
 */
export const watchOutputs = (
	outputs: readonly OutputFile[],
	opened: ReadonlySet<string> = new Set(),
): OpenWatch => ({
	...standing(outputs),
	opened,
	running: false,
})

/** The file did open, so it does not open by itself again. */
export const markOpened = (watch: OpenWatch, path: string): OpenWatch => ({
	...watch,
	opened: new Set([...watch.opened, path]),
})

/**
 * The output to open on its own now, if any. A file handed over opens as it arrives, the first of
 * those handed over together. A page, a picture or a PDF the turn wrote itself opens when the turn
 * has ended. A file only a command made, and every other kind of file, waits to be pressed. What is
 * not opened now is not asked about again until something new happens to it; only the caller knows
 * whether it opened, and says so with `markOpened`.
 */
export function outputToOpen(
	watch: OpenWatch,
	outputs: readonly OutputFile[],
	running: boolean,
): { watch: OpenWatch; open?: OutputFile } {
	// History that arrives, or a command's files found after the turn: nothing happened now.
	if (!running && !watch.running)
		return { watch: { ...watch, ...standing(outputs), running: false } }
	const closed = outputs.filter((file) => !watch.opened.has(file.path))
	const handed = closed
		.filter((file) => (file.handed ?? 0) > (watch.handed.get(file.path) ?? 0))
		.sort((a, b) => (a.handedAt ?? 0) - (b.handedAt ?? 0))[0]
	const wrote = running
		? undefined
		: closed.find(
				(file) =>
					!file.made &&
					AT_TURN_END.test(file.path) &&
					(watch.versions.get(file.path) ?? 0) < file.version,
			)
	const open = handed ?? wrote
	return {
		watch: running
			? { ...watch, handed: handovers(outputs), running }
			: { ...watch, ...standing(outputs), running },
		...(open ? { open } : {}),
	}
}
