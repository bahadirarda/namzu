import { mkdirSync, renameSync as moveSync, readFileSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
	PROJECT_FOLDERS_LIMIT,
	type ProjectFoldersView,
	foldersProblem,
	viewFromOrdered,
} from '../shared/project-folders-protocol.js'

interface Record_ {
	primary: string
	extra: string[]
}

/**
 * The folders each project carries besides its own, and which one is listed first, keyed by the
 * project's folder (the path its conversations, trust and name are kept under, so the project
 * keeps its identity whichever folder is primary). A missing or damaged file means every project
 * carries only its own folder; the next save writes a fresh one, and a damaged file is moved
 * aside rather than read again.
 */
export class ProjectFolderStore {
	private readonly records = new Map<string, Record_>()
	constructor(
		private readonly file: string,
		private readonly options: { onDamaged?: (movedAside: boolean) => void } = {},
	) {
		let text: string
		try {
			text = readFileSync(file, 'utf8')
		} catch {
			return
		}
		try {
			const parsed: unknown = JSON.parse(text)
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape')
			for (const [root, value] of Object.entries(parsed)) {
				const record = value as Partial<Record_> | null
				if (!record || typeof record !== 'object' || !Array.isArray(record.extra)) continue
				const extra = record.extra.filter(
					(item): item is string => typeof item === 'string' && item.length > 0,
				)
				const primary = typeof record.primary === 'string' ? record.primary : root
				this.records.set(root, { primary, extra: extra.slice(0, PROJECT_FOLDERS_LIMIT - 1) })
			}
		} catch {
			let movedAside = false
			try {
				moveSync(file, `${file}.damaged`)
				movedAside = true
			} catch {
				// The file stays where it is; the next save replaces it.
			}
			options.onDamaged?.(movedAside)
		}
	}
	view(root: string): ProjectFoldersView {
		const record = this.records.get(root)
		if (!record) return { root, primary: root, extra: [] }
		const known = record.primary === root || record.extra.includes(record.primary)
		return { root, primary: known ? record.primary : root, extra: [...record.extra] }
	}
	/** The folders the engine is told about besides the project folder. */
	extra(root: string): string[] {
		return [...(this.records.get(root)?.extra ?? [])]
	}
	/** Keeps the list as the dialog showed it: first is the primary. */
	set(root: string, ordered: readonly string[]): ProjectFoldersView {
		const view = viewFromOrdered(root, ordered)
		if (view.extra.length === 0) this.records.delete(root)
		else this.records.set(root, { primary: view.primary, extra: view.extra })
		this.write()
		return this.view(root)
	}
	/** The project's folder moved (a renamed folder Namzu made): its record follows. */
	move(from: string, to: string): void {
		const record = this.records.get(from)
		if (!record) return
		this.records.delete(from)
		this.records.set(to, {
			primary: record.primary === from ? to : record.primary,
			extra: record.extra,
		})
		this.write()
	}
	forget(root: string): void {
		if (this.records.delete(root)) this.write()
	}
	private write(): void {
		mkdirSync(dirname(this.file), { recursive: true })
		writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.records)), {
			mode: 0o600,
		})
		moveSync(`${this.file}.tmp`, this.file)
	}
}

/**
 * Checks a list from the dialog against the disk and the project: each folder exists and is a
 * folder, the project's own is still there, none repeats or nests. Throws in words for the person.
 */
export async function checkFolders(
	root: string,
	ordered: readonly string[],
	caseInsensitive: boolean,
): Promise<void> {
	const problem = foldersProblem(root, ordered, caseInsensitive)
	if (problem) throw new Error(problem)
	for (const folder of ordered) {
		let isFolder = false
		try {
			isFolder = (await stat(folder)).isDirectory()
		} catch {
			throw new Error(`This folder is not there any more: ${folder}`)
		}
		if (!isFolder) throw new Error(`This is not a folder: ${folder}`)
	}
}
