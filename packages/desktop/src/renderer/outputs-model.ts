import { type OutputCardKind, inTemporaryFolder, outputCardKind } from '../shared/output-files.js'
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
	/** Receipts so far: grows when the file is written again, so a viewer knows to read it again. */
	version: number
	/** The conversation made the file, as opposed to editing one that was there. */
	created: boolean
	/** What a person calls it: a page, a document, a picture. */
	cardKind: OutputCardKind
	/** A command or a tool made it, so no edit receipt names it. */
	made?: true
	/** It sits in a temporary folder that goes with the session; a copy can be saved. */
	temporary?: true
	/** It was handed over with present_file. */
	shared?: true
}

/** A result file the host found a turn made by running something. */
export interface MadeOutput {
	path: string
	turn: number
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

/** Every output of the conversation, the most recently written first. */
export function outputFiles(
	thread: Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'undo'>,
	made: readonly MadeOutput[] = [],
	workFolder?: string,
): OutputFile[] {
	const byPath = new Map<string, OutputFile>()
	const turns = [...turnChanges(thread).values()].sort((a, b) => a.turn - b.turn)
	for (const changes of turns) {
		const turnId = thread.turns[changes.turn]?.turnId
		const undone = turnId ? thread.undo?.[turnId]?.status === 'undone' : false
		for (const file of changes.files) {
			if (!file.path || file.path === 'File') continue
			if (undone) {
				// A turn put fully back removes what it created and restores what it edited.
				byPath.delete(file.path)
				continue
			}
			const before = byPath.get(file.path)
			byPath.set(file.path, {
				path: file.path,
				name: baseName(file.path),
				folder: folderOf(file.path),
				kind: previewKind(file.path),
				turn: changes.turn,
				version: (before?.version ?? 0) + file.receiptIds.length,
				created: before?.created ?? file.created,
				cardKind: outputCardKind(file.path),
			})
		}
	}
	// A file a command or a tool made is an output too, unless a receipt already names it (the same
	// path, or the same file written as a path from the work folder) or its turn was undone.
	const written = [...byPath.keys()].map((path) => path.replace(/\\/g, '/').replace(/^\.\//, ''))
	for (const file of made) {
		const turnId = thread.turns[file.turn]?.turnId
		if (turnId && thread.undo?.[turnId]?.status === 'undone') continue
		const flat = file.path.replace(/\\/g, '/')
		if (written.some((path) => flat === path || flat.endsWith(`/${path}`))) continue
		const before = byPath.get(file.path)
		byPath.set(file.path, {
			path: file.path,
			name: baseName(file.path),
			folder: folderOf(file.path),
			kind: previewKind(file.path),
			turn: Math.max(before?.turn ?? 0, file.turn),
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
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		if (!tool || tool.status !== 'completed' || tool.facts?.kind !== 'shared') continue
		const turnId = thread.turns[entry.turn]?.turnId
		if (turnId && thread.undo?.[turnId]?.status === 'undone') continue
		for (const shared of tool.facts.files) {
			const path = shared.path
			if (!path) continue
			const flat = path.replace(/\\/g, '/')
			const old = written.find((name) => flat === name || flat.endsWith(`/${name}`))
			const known = byPath.has(path)
				? path
				: old === undefined
					? undefined
					: [...byPath.keys()].find((key) => key.replace(/\\/g, '/').replace(/^\.\//, '') === old)
			const before = known === undefined ? undefined : byPath.get(known)
			if (known !== undefined && before) {
				byPath.set(known, { ...before, shared: true })
				continue
			}
			byPath.set(path, {
				path,
				name: baseName(path),
				folder: folderOf(path),
				kind: previewKind(path),
				turn: entry.turn,
				version: 1,
				created: true,
				cardKind: outputCardKind(path),
				made: true,
				shared: true,
				...(inTemporaryFolder(path, workFolder) ? { temporary: true as const } : {}),
			})
		}
	}
	return [...byPath.values()].sort((a, b) => b.turn - a.turn || a.name.localeCompare(b.name))
}

/** What a turn's own writing opens when it ends: a page, a picture, a PDF. */
const AT_TURN_END = /\.(html?|svg|png|jpe?g|gif|webp|avif|pdf)$/i

/** What one conversation in this window has had a chance to open by itself. */
export interface OpenWatch {
	/** The version of each output before the turn in hand. */
	versions: ReadonlyMap<string, number>
	/** The files already handed over before it. */
	shared: ReadonlySet<string>
	/** A file opens by itself once. */
	opened: ReadonlySet<string>
	/** A turn has been seen running since the outputs last stood still. */
	running: boolean
}

const standing = (outputs: readonly OutputFile[]): Pick<OpenWatch, 'versions' | 'shared'> => ({
	versions: new Map(outputs.map((file) => [file.path, file.version])),
	shared: new Set(outputs.filter((file) => file.shared).map((file) => file.path)),
})

/** A conversation first seen: what it already holds is not news. */
export const watchOutputs = (outputs: readonly OutputFile[]): OpenWatch => ({
	...standing(outputs),
	opened: new Set(),
	running: false,
})

/**
 * The output to open on its own now, if any. A file handed over opens as it arrives. A page, a
 * picture or a PDF the turn wrote itself opens when the turn has ended. A file only a command made,
 * and every other kind of file, waits to be pressed.
 */
export function outputToOpen(
	watch: OpenWatch,
	outputs: readonly OutputFile[],
	running: boolean,
): { watch: OpenWatch; open?: OutputFile } {
	// History that arrives, or a command's files found after the turn: nothing happened now.
	if (!running && !watch.running)
		return { watch: { ...watch, ...standing(outputs), running: false } }
	const news = outputs.filter(
		(file) =>
			!watch.opened.has(file.path) &&
			(file.shared
				? !watch.shared.has(file.path) || (watch.versions.get(file.path) ?? 0) < file.version
				: !running &&
					!file.made &&
					AT_TURN_END.test(file.path) &&
					(watch.versions.get(file.path) ?? 0) < file.version),
	)
	const open = news.find((file) => file.shared) ?? news[0]
	return {
		watch: {
			...(running ? watch : standing(outputs)),
			opened: new Set([...watch.opened, ...news.map((file) => file.path)]),
			running,
		},
		...(open ? { open } : {}),
	}
}
