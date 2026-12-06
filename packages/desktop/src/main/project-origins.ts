import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

const MAX_FOLDERS = 500
/** What Namzu named a folder before it kept a record of the folders it made. */
const LEGACY_NAME = /^New project( \d+)?$/

/**
 * The folders Namzu itself created for a project (under Documents/Namzu), kept in a file of
 * their own. Only these may be renamed along with their project; a folder the person chose is
 * never touched. A missing or damaged file reads as empty.
 */
export class ProjectOriginStore {
	private paths: string[]
	constructor(private readonly file: string) {
		this.paths = this.read()
	}
	has(path: string): boolean {
		return this.paths.includes(path)
	}
	add(path: string): void {
		if (this.has(path)) return
		this.save([...this.paths, path].slice(-MAX_FOLDERS))
	}
	delete(path: string): void {
		if (this.has(path)) this.save(this.paths.filter((item) => item !== path))
	}
	/** The folder moved: the record follows it. */
	move(from: string, to: string): void {
		this.save([...this.paths.filter((item) => item !== from && item !== to), to])
	}
	private save(next: string[]): void {
		mkdirSync(dirname(this.file), { recursive: true })
		const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
		writeFileSync(temporary, JSON.stringify({ version: 1, paths: next }), { mode: 0o600 })
		renameSync(temporary, this.file)
		this.paths = next
	}
	private read(): string[] {
		try {
			const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as { paths?: unknown }
			return Array.isArray(parsed.paths)
				? parsed.paths.filter((item): item is string => typeof item === 'string')
				: []
		} catch {
			return []
		}
	}
}

/**
 * True for a folder Namzu made: a direct child of `<Documents>/Namzu` that the record lists, or
 * that still carries the name Namzu gave every folder before the record existed ("New project",
 * "New project 2"). Anything else, including a folder the person picked, is theirs.
 */
export function isNamzuFolder(
	path: string,
	namzuParent: string,
	origins: Pick<ProjectOriginStore, 'has'>,
	sameFolder: (a: string, b: string) => boolean = (a, b) => a === b,
): boolean {
	if (!sameFolder(dirname(path), namzuParent)) return false
	return origins.has(path) || LEGACY_NAME.test(basename(path))
}
