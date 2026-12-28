import { expect, it } from 'vitest'
import { turnAutoVerify } from './browser-view-tools.js'

it('turns the tick at once, and takes it back with the reason where it was not saved', async () => {
	const shown = async (write: (on: boolean) => Promise<{ on: boolean; reason?: string }>) => {
		const views: unknown[] = []
		await turnAutoVerify(
			{ read: async () => undefined, write },
			{ on: true },
			(view) => void views.push(view),
		)
		return views
	}

	expect(await shown(async (on) => ({ on }))).toEqual([{ on: false }, { on: false }])
	expect(await shown(async () => ({ on: true, reason: 'Not saved. It is a link.' }))).toEqual([
		{ on: false },
		{ on: true, reason: 'Not saved. It is a link.' },
	])
	expect(
		await shown(async () => {
			throw new Error('gone')
		}),
	).toEqual([{ on: false }, { on: true, reason: 'Not saved.' }])
})
