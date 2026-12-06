import { describe, expect, it } from 'vitest'
import { archiveProjectChats } from './project-archive-chats.js'

function rig(chats: { id: string; running: boolean }[], failing: string[] = []) {
	const calls: string[] = []
	return {
		calls,
		deps: {
			chats: async () => chats,
			stop: async (id: string) => {
				calls.push(`stop:${id}`)
			},
			archive: async (id: string) => {
				calls.push(`archive:${id}`)
				if (failing.includes(id)) throw new Error('busy')
				return { archived: true }
			},
		},
	}
}

describe('archiveProjectChats', () => {
	it('archives every idle chat through the single-chat path', async () => {
		const { deps, calls } = rig([
			{ id: 'a', running: false },
			{ id: 'b', running: false },
		])
		expect(await archiveProjectChats(deps, { stopRunning: false })).toEqual({
			archived: 2,
			skipped: 0,
		})
		expect(calls).toEqual(['archive:a', 'archive:b'])
	})
	it('leaves a working chat alone unless told to stop it', async () => {
		const { deps, calls } = rig([
			{ id: 'a', running: true },
			{ id: 'b', running: false },
		])
		expect(await archiveProjectChats(deps, { stopRunning: false })).toEqual({
			archived: 1,
			skipped: 1,
		})
		expect(calls).toEqual(['archive:b'])
	})
	it('stops a working chat first, then archives it', async () => {
		const { deps, calls } = rig([{ id: 'a', running: true }])
		expect(await archiveProjectChats(deps, { stopRunning: true })).toEqual({
			archived: 1,
			skipped: 0,
		})
		expect(calls).toEqual(['stop:a', 'archive:a'])
	})
	it('counts a refusal and goes on with the rest', async () => {
		const { deps } = rig(
			[
				{ id: 'a', running: false },
				{ id: 'b', running: false },
				{ id: 'c', running: false },
			],
			['b'],
		)
		expect(await archiveProjectChats(deps, { stopRunning: true })).toEqual({
			archived: 2,
			skipped: 1,
		})
	})
	it('has nothing to do for a project without chats', async () => {
		const { deps, calls } = rig([])
		expect(await archiveProjectChats(deps, { stopRunning: true })).toEqual({
			archived: 0,
			skipped: 0,
		})
		expect(calls).toEqual([])
	})
})
