import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { readSiteOrigin } from '../shared/permission-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 256 * 1024
const UNREAD = 'Namzu cannot read the list of allowed sites right now. Try again.'

interface Options {
	file: string
	onError?: (error: unknown, operation: 'read' | 'write') => void
}

function readSites(value: unknown): string[] {
	const listed =
		value && typeof value === 'object' && 'sites' in value && Array.isArray(value.sites)
			? value.sites
			: []
	return listed.flatMap((item: unknown) => readSiteOrigin(item) ?? [])
}

/**
 * The sites the person chose "Always allow" for on the card about reading a page, in a file of the
 * app's own. Only an answer to that card adds to it, and only Desktop reads it: the terminal and
 * unattended runs keep asking by their own site rules.
 */
export class BrowserAllowedSites {
	private sites: string[] = []
	/** The file is there but could not be read: nothing is taken from it, and it is not replaced. */
	private unread = true

	constructor(private readonly options: Options) {
		this.readable()
	}

	list(): string[] {
		this.readable()
		return [...this.sites]
	}

	has(origin: string): boolean {
		this.readable()
		return this.sites.includes(origin)
	}

	add(origins: readonly string[]): void {
		// Built on a list that was not read, the new one would drop what was chosen before.
		if (!this.readable()) throw new Error(UNREAD)
		const next = this.list()
		for (const origin of origins) {
			const site = readSiteOrigin(origin)
			if (site && !next.includes(site)) next.push(site)
		}
		this.save(next)
	}

	remove(origin: string): void {
		if (this.has(origin)) this.save(this.sites.filter((site) => site !== origin))
	}

	private readable(): boolean {
		if (!this.unread) return true
		let failed = false
		const sites = readSites(
			readStoredFile({
				file: this.options.file,
				parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
				onUnreadable: (error) => {
					failed = true
					this.options.onError?.(error, 'read')
				},
			}),
		)
		if (failed) return false
		this.unread = false
		this.sites = sites
		return true
	}

	private save(sites: string[]): void {
		if (!this.readable()) throw new Error(UNREAD)
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const temporary = `${this.options.file}.${process.pid}.${randomUUID()}.tmp`
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, sites }), { mode: 0o600 })
			// A card waits on this: a short try, and the person presses again where it is still held.
			renameResilientSync(temporary, this.options.file, {
				cleanup: true,
				budgetMs: 50,
			})
		} catch (error) {
			this.options.onError?.(error, 'write')
			throw new Error('Namzu could not save this. Check that its data folder is writable.')
		}
		this.sites = sites
	}
}
