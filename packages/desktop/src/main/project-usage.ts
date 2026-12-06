import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import {
	type ProjectUsageRow,
	type ProjectUsageTokens,
	type ProjectUsageView,
	readTokens,
	totalTokens,
} from '../shared/project-usage-protocol.js'
import type { TurnTokens } from '../shared/usage-protocol.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_CONVERSATIONS = 20_000
/** Turn ids kept per conversation, so a turn that is reported twice is counted once. */
const KEPT_TURNS = 24

interface Record_ extends ProjectUsageTokens {
	projectId: string
	/** The first counted turn's end, ISO. */
	first: string
	turns: string[]
}

/**
 * The tokens each conversation has used, summed from the figures the engine sends when a turn
 * ends, kept in a file of their own (`project-usage.json`). A turn still running has no figures
 * here yet, so a total never includes one. A damaged file reads as empty and is replaced by the
 * next write.
 */
export class ProjectUsageStore {
	private records: Record<string, Record_>
	constructor(
		private readonly file: string,
		private readonly options: {
			now?: () => Date
			onError?: (error: unknown, operation: 'read' | 'write') => void
		} = {},
	) {
		this.records = this.read()
	}

	/** Adds one finished turn. A turn already counted adds nothing; the answer says which. */
	record(projectId: string, conversationId: string, turn: TurnTokens): boolean {
		const found = this.records[conversationId]
		if (found && found.projectId !== projectId) return false
		if (found?.turns.includes(turn.turnId)) return false
		const base: Record_ = found ?? {
			projectId,
			input: 0,
			output: 0,
			cacheWrite: 0,
			cacheRead: 0,
			first: (this.options.now?.() ?? new Date()).toISOString(),
			turns: [],
		}
		const next: Record_ = {
			...base,
			input: base.input + turn.input,
			output: base.output + turn.output,
			cacheWrite: base.cacheWrite + turn.cacheWrite,
			cacheRead: base.cacheRead + turn.cacheRead,
			turns: [...base.turns, turn.turnId].slice(-KEPT_TURNS),
		}
		const records = { ...this.records, [conversationId]: next }
		const ids = Object.keys(records)
		for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CONVERSATIONS))) delete records[id]
		this.save(records)
		return true
	}

	/** A conversation left Namzu: what it used goes with it. */
	forget(conversationId: string): void {
		if (!(conversationId in this.records)) return
		const records = { ...this.records }
		delete records[conversationId]
		this.save(records)
	}

	/** Every conversation of a project that Namzu no longer lists is dropped from the sums. */
	view(
		projectId: string,
		conversations: readonly { id: string; title: string; replied: boolean }[],
	): ProjectUsageView {
		const totals: ProjectUsageTokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }
		const rows: ProjectUsageRow[] = []
		let unreadable = 0
		for (const conversation of conversations) {
			const record = this.records[conversation.id]
			if (!record || record.projectId !== projectId) {
				if (conversation.replied) unreadable++
				continue
			}
			totals.input += record.input
			totals.output += record.output
			totals.cacheWrite += record.cacheWrite
			totals.cacheRead += record.cacheRead
			rows.push({
				conversationId: conversation.id,
				title: conversation.title,
				made: record.first,
				tokens: totalTokens(record),
			})
		}
		rows.sort((a, b) => b.tokens - a.tokens || a.conversationId.localeCompare(b.conversationId))
		return { totals, rows, unreadable }
	}

	private save(next: Record<string, Record_>): void {
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, conversations: next }), {
				mode: 0o600,
			})
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.options.onError?.(error, 'write')
		}
		this.records = next
	}

	private read(): Record<string, Record_> {
		try {
			const text = readFileSync(this.file, 'utf8')
			if (text.length > MAX_FILE_BYTES) throw new Error('too large')
			const parsed = JSON.parse(text) as { conversations?: Record<string, unknown> }
			const out: Record<string, Record_> = {}
			for (const [id, value] of Object.entries(parsed.conversations ?? {})) {
				const item = value as Record<string, unknown> | null
				const tokens = readTokens(item)
				if (
					!item ||
					!tokens ||
					typeof item.projectId !== 'string' ||
					typeof item.first !== 'string' ||
					!Array.isArray(item.turns)
				)
					continue
				out[id] = {
					...tokens,
					projectId: item.projectId,
					first: item.first,
					turns: item.turns.filter((turn): turn is string => typeof turn === 'string'),
				}
			}
			return out
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.options.onError?.(error, 'read')
			return {}
		}
	}
}
