import { describe, expect, it } from 'vitest'
import type { UpdateInstallResult } from '../shared/update-protocol.js'
import { createSmokeUpdateRequest } from './smoke-update-request.js'

function setup(results: UpdateInstallResult[]) {
	const files = new Set<string>(['/w/restart-now'])
	const calls: string[] = []
	const request = createSmokeUpdateRequest({
		file: '/w/restart-now',
		exists: (path) => files.has(path),
		remove: (path) => void files.delete(path),
		install: async () => {
			calls.push('install')
			return results.shift() ?? { ok: true }
		},
	})
	return { files, calls, request }
}

describe('the install smoke restart request', () => {
	it('keeps the request while no update is ready, so a request sent early is not lost', async () => {
		const { files, calls, request } = setup([
			{ ok: false, error: 'No update is ready to install.' },
			{ ok: true },
		])
		await request.poll()
		expect(files.has('/w/restart-now')).toBe(true)
		await request.poll()
		expect(calls).toEqual(['install', 'install'])
		expect(files.has('/w/restart-now')).toBe(false)
	})

	it('takes the request once the app answered it, with blockers or another error', async () => {
		const blocked = setup([{ ok: false, blockers: ['agentRunning' as never] }])
		await blocked.request.poll()
		expect(blocked.files.has('/w/restart-now')).toBe(false)
		const failed = setup([{ ok: false, error: 'The update could not be downloaded again.' }])
		await failed.request.poll()
		expect(failed.files.has('/w/restart-now')).toBe(false)
	})

	it('does nothing without a request and never overlaps two calls', async () => {
		const none = setup([])
		none.files.clear()
		await none.request.poll()
		expect(none.calls).toEqual([])
		const { calls, request } = setup([{ ok: true }])
		await Promise.all([request.poll(), request.poll()])
		expect(calls).toEqual(['install'])
	})
})
