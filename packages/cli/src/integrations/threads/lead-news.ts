/**
 * What a project's threads reported that no reply of the project chat has carried yet, kept beside
 * the conversation. A client may hold back the reply that would carry it (the person pressed Stop),
 * and the engine can close before the next message. A file that cannot be read or written only loses
 * that safety: the words stay in memory, and the thread's own transcript and record are untouched.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'

import { cliLogger } from '../../logging.js'

/** The newest entries kept, and the largest one, in characters. */
const MAX_ENTRIES = 100
const MAX_ENTRY = 40_000

export function readLeadNews(file: string): readonly string[] {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8')) as { news?: unknown }
		return Array.isArray(parsed.news)
			? parsed.news.filter((text): text is string => typeof text === 'string').slice(-MAX_ENTRIES)
			: []
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
			cliLogger().warn('thread news unreadable', { 'namzu.threads.news.path': file })
		return []
	}
}

/** Writes what still waits; with nothing waiting the file goes. */
export function writeLeadNews(file: string, news: readonly string[]): void {
	try {
		if (news.length === 0) {
			rmSync(file, { force: true })
			return
		}
		mkdirSync(dirname(file), { recursive: true })
		const temporary = temporaryPathFor(file)
		writeFileSync(
			temporary,
			JSON.stringify({
				version: 1,
				news: news.slice(-MAX_ENTRIES).map((text) => text.slice(0, MAX_ENTRY)),
			}),
			{ mode: 0o600 },
		)
		renameResilientSync(temporary, file, { cleanup: true })
	} catch {
		cliLogger().warn('thread news not saved', { 'namzu.threads.news.path': file })
	}
}
