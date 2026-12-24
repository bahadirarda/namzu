/**
 * What a paused reply was sent with, kept beside its conversation: the approval settings, what the
 * host narrowed for it and, for a Pal, the computer it ran on. An engine that restarts between the
 * pause and the retry reads them back, so the reply is retried under the permission it had. A file
 * that cannot be read or written only loses that: the client is then asked for the settings.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { type SessionId, renameResilientSync, temporaryPathFor } from '@namzu/sdk'

import { cliLogger } from '../logging.js'

export function retrySettingsFile(
	paths: { sessionDir(ids: { sessionId: SessionId }): string },
	sessionId: SessionId,
): string {
	return join(paths.sessionDir({ sessionId }), 'retry-settings.json')
}

export function readRetrySettings<T extends { turnId: string; settings: object }>(
	file: string,
): T | undefined {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
			version?: unknown
			kept?: unknown
		}
		const kept = parsed.kept as Partial<T> | undefined
		return parsed.version === 1 &&
			typeof kept?.turnId === 'string' &&
			typeof kept.settings === 'object' &&
			kept.settings !== null
			? (kept as T)
			: undefined
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
			cliLogger().warn('retry settings unreadable', {
				'namzu.retry.settings.path': file,
			})
		return undefined
	}
}

export function writeRetrySettings(file: string, kept: { turnId: string } | undefined): void {
	if (!kept) return
	try {
		mkdirSync(dirname(file), { recursive: true })
		const temporary = temporaryPathFor(file)
		writeFileSync(temporary, JSON.stringify({ version: 1, kept }), {
			mode: 0o600,
		})
		renameResilientSync(temporary, file, { cleanup: true })
	} catch {
		cliLogger().warn('retry settings not saved', {
			'namzu.retry.settings.path': file,
		})
	}
}
