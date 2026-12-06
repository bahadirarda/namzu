import { describe, expect, it } from 'vitest'
import { folderCheckResult } from './folder-trust-dialog.js'

describe('folderCheckResult', () => {
	it('is checking until main answers', () => {
		expect(folderCheckResult(undefined, false)).toEqual({ state: 'checking' })
	})
	it('is done with what was found', () => {
		const view = { found: ['1 hook'] }
		expect(folderCheckResult(view, false)).toEqual({ state: 'done', view })
	})
	it('is failed when main says the check could not run, or the call itself failed', () => {
		expect(folderCheckResult({ found: [], failed: true }, false).state).toBe('failed')
		expect(folderCheckResult(undefined, true).state).toBe('failed')
	})
})
