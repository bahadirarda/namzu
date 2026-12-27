import { describe, expect, it } from 'vitest'

import { editJsoncMember } from './jsonc-edit.js'
import { parseJsonc } from './jsonc.js'

/** One member of a hand-written file changes; every comment and every other member stays. */

const file = `// my keys
{
	"Chat": {
		// send
		"chat:undo": "ctrl+y", // was ctrl+_
		"chat:redo": [
			"ctrl+r", /* the second */
			"ctrl+t"
		]
		// last
	}
}
`

const comments = ['// my keys', '// send', '// was ctrl+_', '/* the second */', '// last']

describe('editing a JSON file with comments', () => {
	it.each([
		['replaces a value', 'chat:undo', 'ctrl+u'],
		['replaces a list that holds a comment', 'chat:redo', ['ctrl+a', 'ctrl+b']],
		['removes a member that holds a comment', 'chat:redo', undefined],
		['adds a member', 'chat:stash', 'ctrl+s'],
	])('%s and keeps every comment', (_what, name, value) => {
		const next = editJsoncMember(file, 'Chat', name, value)

		const chat = (parseJsonc(next) as { Chat: Record<string, unknown> }).Chat
		expect(chat[name]).toEqual(value)
		for (const comment of comments) expect(next).toContain(comment)
	})

	it('writes into a file that holds only comments', () => {
		const next = editJsoncMember('// nothing yet\n', 'Chat', 'chat:undo', 'ctrl+u')

		expect(next).toContain('// nothing yet')
		expect(parseJsonc(next)).toEqual({ Chat: { 'chat:undo': 'ctrl+u' } })
	})

	it('removes a member whose comma stands after a comment', () => {
		const next = editJsoncMember('{"G": {"a": 1 /* one */, "b": 2}}', 'G', 'a', undefined)

		expect(parseJsonc(next)).toEqual({ G: { b: 2 } })
		expect(next).toContain('/* one */')
	})

	it('refuses a file it cannot change in place', () => {
		expect(() => editJsoncMember('{"Chat": 3}', 'Chat', 'a', 'b')).toThrow('does not hold')
		expect(() => editJsoncMember('[1]', 'Chat', 'a', 'b')).toThrow()
	})
})
