/**
 * The pages a person visited, in a file of their own that only this app reads. A page has one row
 * a day, so opening it again moves it up and a removed row takes that day's visits with it.
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import {
	type BrowserHistoryAnswer,
	type BrowserHistoryRequest,
	type BrowserSuggestion,
	type BrowserVisit,
	HISTORY_PAGE,
	MAX_HISTORY_ROWS,
	bareAddress,
	shownAddress,
} from '../shared/browser-history.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_URL = 2048
const MAX_TITLE = 200
const MAX_FILE_BYTES = 16 * 1024 * 1024
const SUGGESTIONS = 8
const WRITE_AFTER_MS = 1000

interface Row {
	id: string
	url: string
	title: string
	at: number
	/** How often it was opened that day. */
	visits: number
}

export interface BrowsingHistoryOptions {
	file: string
	now?: () => number
	/** A file that could not be read or written; the browser works without it. */
	onError?: (error: unknown, operation: 'read' | 'write') => void
}

function readRows(value: unknown): Row[] {
	const rows = (value as { rows?: unknown } | undefined)?.rows
	if (!Array.isArray(rows)) return []
	return rows
		.filter(
			(row): row is Row =>
				Boolean(row) &&
				typeof row.id === 'string' &&
				typeof row.url === 'string' &&
				/^https?:\/\//i.test(row.url) &&
				typeof row.title === 'string' &&
				Number.isFinite(row.at) &&
				Number.isFinite(row.visits),
		)
		.sort((a, b) => b.at - a.at)
		.slice(0, MAX_HISTORY_ROWS)
}

const sameDay = (a: number, b: number): boolean =>
	new Date(a).toDateString() === new Date(b).toDateString()

function hostOf(url: string): string {
	try {
		return new URL(url).host.replace(/^www\./, '')
	} catch {
		return ''
	}
}

/** Every word typed is somewhere in the address, whole or as shown, or in the title. */
function matches(row: Row, words: readonly string[]): boolean {
	const text = `${row.url} ${shownAddress(row.url)} ${row.title}`.toLowerCase()
	return words.every((word) => text.includes(word))
}

const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean)

export class BrowsingHistory {
	/** The newest first. Read at the first use. */
	private rows: Row[] | undefined
	private timer: ReturnType<typeof setTimeout> | undefined
	private unwritten = false

	constructor(private readonly options: BrowsingHistoryOptions) {}

	/** `url` is already cleaned of what should not be written down. */
	record(url: string, title: string): void {
		if (url.length > MAX_URL || !/^https?:\/\//i.test(url)) return
		const rows = this.all()
		if (!this.rows) return
		const at = (this.options.now ?? Date.now)()
		const found = rows.findIndex((row) => row.url === url && sameDay(row.at, at))
		const [earlier] = found < 0 ? [] : rows.splice(found, 1)
		rows.unshift({
			id: earlier?.id ?? randomUUID(),
			url,
			title: title.slice(0, MAX_TITLE) || earlier?.title || this.titleOf(url),
			at,
			visits: (earlier?.visits ?? 0) + 1,
		})
		if (rows.length > MAX_HISTORY_ROWS) rows.length = MAX_HISTORY_ROWS
		this.changed()
	}

	/** A page names itself after it was recorded. Nothing is added for an address not there. */
	retitle(url: string, title: string): void {
		const named = title.slice(0, MAX_TITLE)
		const row = this.all().find((row) => row.url === url)
		if (!row || !named || row.title === named) return
		row.title = named
		this.changed()
	}

	handle(request: BrowserHistoryRequest): BrowserHistoryAnswer {
		switch (request.kind) {
			case 'suggest':
				return { suggestions: this.suggest(request.query) }
			case 'list':
				return this.list(request.query, request.offset)
			case 'remove': {
				const gone = new Set(request.ids)
				this.keep((row) => !gone.has(row.id))
				return {}
			}
			case 'forget':
				this.keep((row) => row.url !== request.url)
				return {}
		}
	}

	/** How many sites it holds and the last one visited; undefined when it could not be read. */
	sites(): { sites: number; last?: string } | undefined {
		const all = this.all()
		if (!this.rows) return undefined
		const [last, ...others] = new Set(all.map((row) => hostOf(row.url)))
		return last === undefined ? { sites: 0 } : { sites: others.length + 1, last }
	}

	clear(): void {
		this.keep(() => false)
	}

	/** Writes what is waiting. */
	flush(): void {
		if (this.unwritten) this.write()
	}

	private write(): boolean {
		if (this.timer) clearTimeout(this.timer)
		this.timer = undefined
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const temporary = `${this.options.file}.${process.pid}.${randomUUID()}.tmp`
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, rows: this.rows ?? [] }), {
				mode: 0o600,
			})
			renameResilientSync(temporary, this.options.file, { cleanup: true })
			this.unwritten = false
			return true
		} catch (error) {
			this.options.onError?.(error, 'write')
			return false
		}
	}

	private suggest(query: string): BrowserSuggestion[] {
		const words = wordsOf(query)
		// Nothing is offered before something is typed.
		if (words.length === 0) return []
		const typed = bareAddress(query.trim().toLowerCase())
		const pages = new Map<string, { row: Row; visits: number }>()
		for (const row of this.all()) {
			const page = pages.get(row.url)
			// Rows are the newest first: the first one of an address carries its title and time.
			if (page) page.visits += row.visits
			else pages.set(row.url, { row, visits: row.visits })
		}
		const starts = ({ row }: { row: Row }) =>
			Boolean(typed) && shownAddress(row.url).toLowerCase().startsWith(typed)
		return [...pages.values()]
			.filter(({ row }) => matches(row, words))
			.sort(
				(a, b) =>
					Number(starts(b)) - Number(starts(a)) || b.visits - a.visits || b.row.at - a.row.at,
			)
			.slice(0, SUGGESTIONS)
			.map(({ row }) => ({ url: row.url, title: row.title, address: shownAddress(row.url) }))
	}

	private list(query: string, offset: number): BrowserHistoryAnswer {
		const words = wordsOf(query)
		const all = this.all()
		// A file that could not be read is not an empty history: the list says it failed.
		if (!this.rows) throw new Error('The browsing history could not be read.')
		const found = all.filter((row) => matches(row, words))
		return {
			total: found.length,
			visits: found.slice(offset, offset + HISTORY_PAGE).map(
				({ id, url, title, at }): BrowserVisit => ({
					id,
					url,
					title: title || shownAddress(url),
					host: hostOf(url),
					at,
				}),
			),
		}
	}

	private titleOf(url: string): string {
		return this.rows?.find((row) => row.url === url)?.title ?? ''
	}

	/**
	 * Removing is written at once: what a person removed must not be there after a crash. One that
	 * cannot be written is not reported as done: the lines stay, and the list says so by showing them.
	 */
	private keep(wanted: (row: Row) => boolean): void {
		const before = this.all()
		if (!this.rows) throw new Error('The browsing history could not be read.')
		this.rows = before.filter(wanted)
		this.unwritten = true
		if (this.write()) return
		this.rows = before
		throw new Error('The browsing history could not be written.')
	}

	private all(): Row[] {
		if (this.rows) return this.rows
		let unreadable = false
		const stored = readStoredFile({
			file: this.options.file,
			parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
			onDamaged: () => undefined,
			onUnreadable: (error) => {
				unreadable = true
				this.options.onError?.(error, 'read')
			},
		})
		// A file that could not be opened is read again next time, and nothing is written over it.
		if (unreadable) return []
		this.rows = readRows(stored)
		return this.rows
	}

	private changed(): void {
		this.unwritten = true
		if (this.timer) return
		this.timer = setTimeout(() => this.flush(), WRITE_AFTER_MS)
		this.timer.unref?.()
	}
}
