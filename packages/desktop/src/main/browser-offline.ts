import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * A local page that Namzu opened has no web access: it was written by the model or taken from
 * somewhere, and nobody chose to let it send anything out. A page the person opens themselves loads
 * as any other, and so does one they allow, while it reads as it did when they allowed it and until
 * the app is closed.
 */

/** A file's address as it names the file: without what stands after the path. */
export function fileKey(url: string): string | undefined {
	if (!/^file:/i.test(url)) return undefined
	try {
		const parsed = new URL(url)
		parsed.search = ''
		parsed.hash = ''
		return parsed.href
	} catch {
		return undefined
	}
}

/** Whether a request would leave this page for a server. */
export function reachesWeb(url: string): boolean {
	return /^(https?|wss?|ftp):/i.test(url)
}

/**
 * A web font that does not load is not worth telling the person about; a font of icons is, since
 * the page reads wrong without it.
 */
export function worthSaying(url: string, resourceType: string | undefined): boolean {
	if (resourceType === 'font') return false
	if (resourceType !== 'stylesheet') return true
	const sheet = /^https?:\/\/fonts\.googleapis\.com(\/.*)$/i.exec(url)?.[1]
	return sheet === undefined || /icon|symbol/i.test(sheet)
}

/** What a file holds, as one value to compare; undefined when it cannot be read. */
export function fileVersion(key: string): string | undefined {
	try {
		return createHash('sha256')
			.update(readFileSync(fileURLToPath(key)))
			.digest('hex')
	} catch {
		return undefined
	}
}

/** How many allowed files of one conversation are remembered. */
const MAX_ALLOWED = 50

interface Allowed {
	/** What the file held when the person allowed it. */
	version: string | undefined
	/** Whether it comes back without web access after a restart: not once they open it themselves. */
	comesBackShut: boolean
}

/** Which of a conversation's local files have no web access. */
export class LocalPages {
	private readonly closed = new Set<string>()
	/** Allowed by the person: Namzu opening it again does not take the web away. */
	private readonly allowed = new Map<string, Allowed>()

	constructor(private readonly versionOf: (key: string) => string | undefined = fileVersion) {}

	/** A file is about to be opened, by Namzu or by the person. */
	opened(url: string, byNamzu: boolean): void {
		if (byNamzu) {
			this.follow(url)
			return
		}
		this.recheck(url)
		// Opened by the person it loads as any page; that is no leave for what Namzu opens later.
		const key = fileKey(url)
		if (!key) return
		this.closed.delete(key)
		const allowed = this.allowed.get(key)
		if (allowed) allowed.comesBackShut = false
	}

	/** Reached by Namzu, or from a page that has no web access. */
	follow(url: string): void {
		this.recheck(url)
		const key = fileKey(url)
		if (!key || this.allowed.has(key)) return
		// None is forgotten: a tab may still show it, or lead back to it.
		this.closed.add(key)
	}

	/** A yes was to the file as it read then: one that has changed since is shut again. */
	recheck(url: string): void {
		const key = fileKey(url)
		const allowed = key ? this.allowed.get(key) : undefined
		if (!key || !allowed || this.versionOf(key) === allowed.version) return
		this.allowed.delete(key)
		this.closed.add(key)
	}

	allow(url: string): void {
		const key = fileKey(url)
		if (!key) return
		this.closed.delete(key)
		this.allowed.delete(key)
		this.allowed.set(key, { version: this.versionOf(key), comesBackShut: true })
		for (const oldest of this.allowed.keys()) {
			if (this.allowed.size <= MAX_ALLOWED) break
			this.allowed.delete(oldest)
		}
	}

	offline(url: string): boolean {
		const key = fileKey(url)
		return key !== undefined && this.closed.has(key)
	}

	/** What is shut after a restart. A yes is not kept over one. */
	saved(): string[] {
		const again = [...this.allowed].filter(([, allowed]) => allowed.comesBackShut)
		return [...new Set([...this.closed, ...again.map(([key]) => key)])]
	}

	restore(value: unknown): void {
		if (!Array.isArray(value)) return
		for (const url of value) if (typeof url === 'string') this.follow(url)
	}
}
