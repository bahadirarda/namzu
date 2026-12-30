/**
 * One record for each kept conversation, readable by its owner only. A record says where the holder
 * listens and the token it answers to; whether the holder is alive is asked over that socket
 * (`client.ts`), never read from a process id.
 */
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { writeJsonAtomic } from '../schedule/store/atomic.js'
import { ensurePrivateDir, keptRecordsDir } from './paths.js'

export type KeptState = 'working' | 'waiting' | 'idle' | 'done' | 'failed'

export interface KeptRecord {
	readonly v: number
	readonly kind: 'kept'
	readonly id: string
	readonly cliVersion: string
	readonly conversationId?: string
	readonly folder: string
	readonly address: string
	readonly token: string
	/** For display only. */
	readonly holderPid: number
	readonly startedAt: string
	readonly state: KeptState
	/** What the conversation is called, once it has a name. */
	readonly name?: string
	/** The options it was started with, for starting it again after it was ended for being idle. */
	readonly args?: readonly string[]
	/** When its program ended. */
	readonly endedAt?: string
}

const ID = /^[0-9a-f]{8}$/u
const STATES: readonly string[] = ['working', 'waiting', 'idle', 'done', 'failed']

export function keptRecordPath(namzuHome: string, id: string): string {
	if (!ID.test(id)) throw new Error('Not the id of a kept conversation.')
	return join(keptRecordsDir(namzuHome), `${id}.json`)
}

export function writeKeptRecord(namzuHome: string, record: KeptRecord): void {
	ensurePrivateDir(keptRecordsDir(namzuHome))
	writeJsonAtomic(keptRecordPath(namzuHome, record.id), record)
}

export function removeKeptRecord(namzuHome: string, id: string): void {
	rmSync(keptRecordPath(namzuHome, id), { force: true })
}

/** The record of `id`, or `undefined` when there is none that can be read. */
export function readKeptRecord(namzuHome: string, id: string): KeptRecord | undefined {
	if (!ID.test(id)) return undefined
	try {
		const value = JSON.parse(readFileSync(keptRecordPath(namzuHome, id), 'utf8')) as KeptRecord
		const whole =
			value.kind === 'kept' &&
			value.id === id &&
			typeof value.v === 'number' &&
			typeof value.cliVersion === 'string' &&
			typeof value.folder === 'string' &&
			typeof value.address === 'string' &&
			typeof value.token === 'string' &&
			typeof value.startedAt === 'string' &&
			STATES.includes(value.state)
		return whole ? value : undefined
	} catch {
		return undefined
	}
}

/** Every record, oldest first. */
export function listKeptRecords(namzuHome: string): KeptRecord[] {
	let names: string[]
	try {
		names = readdirSync(keptRecordsDir(namzuHome))
	} catch {
		return []
	}
	return names
		.filter((name) => name.endsWith('.json'))
		.map((name) => readKeptRecord(namzuHome, name.slice(0, -'.json'.length)))
		.filter((record) => record !== undefined)
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
}
