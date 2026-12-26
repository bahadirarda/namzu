import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	ConversationCheckoutStore,
	checkoutPresent,
	readCheckout,
} from './conversation-checkouts.js'

let directory: string
beforeEach(() => {
	directory = mkdtempSync(join(tmpdir(), 'namzu-checkouts-'))
})
afterEach(() => {
	chmodSync(directory, 0o700)
	rmSync(directory, { recursive: true, force: true })
})

const checkout = () => ({
	path: join(directory, 'copy'),
	folder: join(directory, 'copy'),
	label: 'copy',
	branch: 'namzu/copy',
})

describe('the list of conversations that work in a worktree', () => {
	it('is read back after a restart', () => {
		const file = join(directory, 'list.json')
		new ConversationCheckoutStore(file).set('one', checkout())
		expect(new ConversationCheckoutStore(file).get('one')).toEqual(checkout())
	})

	it('sets a damaged file aside instead of writing over it', () => {
		const file = join(directory, 'list.json')
		writeFileSync(file, '{ not a list')
		const errors: unknown[] = []
		const store = new ConversationCheckoutStore(file, (error) => errors.push(error))
		store.set('one', checkout())
		expect(readFileSync(`${file}.unread`, 'utf8')).toBe('{ not a list')
		expect(errors).toHaveLength(1)
	})

	// A folder that refuses writes: not something Windows or a superuser can set up this way.
	it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
		'keeps an entry for this run, and says so, when it cannot be written down',
		() => {
			const file = join(directory, 'list.json')
			const errors: unknown[] = []
			const store = new ConversationCheckoutStore(file, (error) => errors.push(error))
			chmodSync(directory, 0o500)
			expect(() => store.set('one', checkout())).toThrow()
			expect(store.get('one')).toEqual(checkout())
			store.note('two', checkout())
			expect(store.get('two')).toEqual(checkout())
			expect(errors).toHaveLength(1)
		},
	)

	it('refuses an entry whose folder is outside its worktree', () => {
		expect(readCheckout({ ...checkout(), folder: directory })).toBeUndefined()
		expect(readCheckout({ ...checkout(), folder: join(directory, 'copy', '..') })).toBeUndefined()
		expect(readCheckout({ ...checkout(), path: 'copy' })).toBeUndefined()
	})

	it('does not take a plain folder left where a worktree was for the worktree', () => {
		mkdirSync(join(directory, 'copy'))
		expect(checkoutPresent(checkout())).toBe(false)
		writeFileSync(join(directory, 'copy', '.git'), 'gitdir: ../admin\n')
		expect(checkoutPresent(checkout())).toBe(false)
		mkdirSync(join(directory, 'admin'))
		writeFileSync(join(directory, 'admin', 'gitdir'), join(directory, 'copy', '.git'))
		expect(checkoutPresent(checkout())).toBe(true)
	})
})
