/**
 * The tool list a turn was started with (`--tools`, `--disallowed-tools`), kept
 * beside its conversation, so `namzu drain`, which takes no flags, goes on with
 * no more tools than the turn had. A file that cannot be read or written only
 * loses that.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { type SessionId, renameResilientSync, temporaryPathFor } from '@namzu/sdk'

import { cliLogger } from '../../logging.js'

export interface TurnTools {
	readonly onlyTools?: readonly string[]
	readonly withheldTools?: readonly string[]
}

type Paths = { sessionDir(ids: { sessionId: SessionId }): string }

const fileOf = (paths: Paths, sessionId: SessionId): string =>
	join(paths.sessionDir({ sessionId }), 'turn-tools.json')

export function writeTurnTools(
	paths: Paths,
	sessionId: SessionId,
	turnId: string,
	tools: TurnTools,
): void {
	if (!tools.onlyTools && !tools.withheldTools?.length) return
	const file = fileOf(paths, sessionId)
	try {
		mkdirSync(paths.sessionDir({ sessionId }), { recursive: true })
		const temporary = temporaryPathFor(file)
		writeFileSync(temporary, JSON.stringify({ version: 1, turnId, ...tools }), { mode: 0o600 })
		renameResilientSync(temporary, file, { cleanup: true })
	} catch {
		cliLogger().warn('turn tool list not saved', { 'namzu.turn.tools.path': file })
	}
}

/** The list the turn `turnId` was started with, when one was kept. */
export function readTurnTools(
	paths: Paths,
	sessionId: SessionId,
	turnId: string,
): TurnTools | undefined {
	const file = fileOf(paths, sessionId)
	const names = (value: unknown): value is string[] =>
		Array.isArray(value) && value.every((name) => typeof name === 'string')
	try {
		const kept = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
		if (kept.version !== 1 || kept.turnId !== turnId) return undefined
		return {
			...(names(kept.onlyTools) ? { onlyTools: kept.onlyTools } : {}),
			...(names(kept.withheldTools) ? { withheldTools: kept.withheldTools } : {}),
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
			cliLogger().warn('turn tool list unreadable', { 'namzu.turn.tools.path': file })
		return undefined
	}
}
