import { expect, it, vi } from 'vitest'

import type { FileCheckpointStore } from '../checkpoints/store.js'
import { turnChanges } from './turn-changes.js'
import { REFUSED_NOTICE } from './workspace-diff.js'

it('names a file the rules refuse, and does not read what was saved of it', async () => {
	const read = vi.fn(async () => Buffer.from('a saved secret\n'))
	const blob = { sha256: 'x', size: 15, stored: true }
	const store = {
		latestTurn: async () => ({
			label: 'do it',
			status: 'done',
			expired: false,
			files: [{ rel: 'conf/secret.env', before: blob, after: blob, pending: false, read }],
			skipped: [],
			uncoveredShell: false,
		}),
	} as unknown as FileCheckpointStore
	const set = await turnChanges(store, undefined, undefined, (path) =>
		path === 'conf/secret.env' ? 'refused' : null,
	)
	expect(set).toMatchObject({
		files: [{ path: 'conf/secret.env', hunks: [], notice: REFUSED_NOTICE }],
	})
	expect(read).not.toHaveBeenCalled()
})
