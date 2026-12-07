/**
 * The model a scheduled run ran on, kept beside the schedule by the run's conversation id. The
 * conversation's own journal names the model but not its service, and a person who opens the run
 * and writes a follow-up must reach the service the task used, never the one the app happens to be
 * set to. Read at the moment the conversation is opened.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SchedulePaths } from '../paths.js'
import { ensureDir, writeJsonAtomic } from './atomic.js'

export interface RunModel {
	readonly provider: string
	readonly model?: string
	readonly effort?: string
}

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/

const fileOf = (paths: SchedulePaths, sessionId: string): string =>
	join(paths.root, 'run-models', `${sessionId}.json`)

/** Remember the model of a run's conversation. Never throws: the run does not depend on it. */
export function writeRunModel(paths: SchedulePaths, sessionId: string, model: RunModel): void {
	if (!SESSION_ID.test(sessionId)) return
	try {
		ensureDir(join(paths.root, 'run-models'))
		writeJsonAtomic(fileOf(paths, sessionId), { v: 1, ...model })
	} catch {}
}

/** The model a conversation's scheduled run used; undefined for any other conversation. */
export function readRunModel(paths: SchedulePaths, sessionId: string): RunModel | undefined {
	if (!SESSION_ID.test(sessionId)) return undefined
	try {
		const raw = JSON.parse(readFileSync(fileOf(paths, sessionId), 'utf8')) as Record<
			string,
			unknown
		>
		if (raw.v !== 1 || typeof raw.provider !== 'string' || !raw.provider) return undefined
		return {
			provider: raw.provider,
			...(typeof raw.model === 'string' && raw.model ? { model: raw.model } : {}),
			...(typeof raw.effort === 'string' && raw.effort ? { effort: raw.effort } : {}),
		}
	} catch {
		return undefined
	}
}
