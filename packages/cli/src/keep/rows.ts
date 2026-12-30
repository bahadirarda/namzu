/** Kept conversations as the agents screen lists them. */
import { sayToKept, stopKept } from './client.js'
import { keptName, listKept } from './list.js'
import { type KeptState, listKeptRecords, readKeptRecord, removeKeptRecord } from './records.js'

export interface KeptRow {
	readonly id: string
	readonly folder: string
	/** The conversation's name; absent until it has one. */
	readonly name: string | undefined
	readonly conversationId: string | undefined
	readonly state: KeptState
}

export interface KeptSource {
	/** What the records say now. */
	rows(): readonly KeptRow[]
	/** Put right the records of holders that are gone. */
	tidy(): Promise<void>
	/** Send `text` as its next turn. False when it did not take it. */
	say(id: string, text: string): Promise<boolean>
	/** End its program; the row stays while there is a conversation to resume. */
	stop(id: string): Promise<void>
	/** End it if it runs, and take it off the list. */
	forget(id: string): Promise<void>
}

/** `own` is the id of the conversation this very process holds, which is not listed. */
export function keptSource(namzuHome: string, own?: string): KeptSource {
	const stop = async (id: string): Promise<void> => {
		const record = readKeptRecord(namzuHome, id)
		if (!record || record.state === 'done' || record.state === 'failed') return
		const result = await stopKept(record)
		if (result !== 'stopped' && result !== 'gone') throw new Error(`${id} was not stopped.`)
	}
	return {
		rows: () =>
			listKeptRecords(namzuHome)
				.filter((record) => record.id !== own)
				.map((record) => ({
					id: record.id,
					folder: record.folder,
					name: record.name === undefined ? undefined : keptName(record),
					conversationId: record.conversationId,
					state: record.state,
				})),
		async tidy() {
			await listKept(namzuHome)
		},
		async say(id, text) {
			const record = readKeptRecord(namzuHome, id)
			return record ? sayToKept(record, { typed: text }) : false
		},
		stop,
		async forget(id) {
			await stop(id)
			removeKeptRecord(namzuHome, id)
		},
	}
}
