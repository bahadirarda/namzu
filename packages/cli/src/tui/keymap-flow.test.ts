import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolveNamzuHome } from '../integrations/state/home.js'
import { keybindingsPath, loadKeybindings } from './keybindings.js'
import {
	type KeymapHost,
	type KeymapPickerState,
	captureKey,
	chooseKeymap,
	openKeymap,
} from './keymap-flow.js'
import { keysOf, setKeyOverrides } from './keymap.js'

/** A shortcut changed from the list is written into the person's own file, or not at all. */

const written = `// my shortcuts
{
	"Chat": {
		"chat:undo": "meta+y" // mine
	}
}
`

const reload = () => setKeyOverrides(loadKeybindings(keybindingsPath()).overrides)

beforeEach(() => {
	mkdirSync(resolveNamzuHome(), { recursive: true })
	writeFileSync(keybindingsPath(), written)
	reload()
})

afterEach(() => setKeyOverrides(new Map()))

it('starts from a file that is taken whole', () => {
	expect(loadKeybindings(keybindingsPath()).warnings).toEqual([])
	expect(keysOf('chat:undo')).toEqual(['meta+y'])
})

function host() {
	const said: string[] = []
	let picker: KeymapPickerState | null = null
	const made: KeymapHost = {
		say: (text) => said.push(text),
		show: (next) => {
			picker = next
		},
		openFile: () => {},
		reload,
	}
	const shown = () => picker as KeymapPickerState
	/** The list, the action's row, then the row of its menu. */
	const open = (id: string, row: string) => {
		openKeymap(made)
		const list = shown() as Extract<KeymapPickerState, { kind: 'keymap' }>
		chooseKeymap(made, list, list.values.indexOf(id))
		const menu = shown() as Extract<KeymapPickerState, { kind: 'keymap-action' }>
		chooseKeymap(made, menu, menu.values.indexOf(row))
	}
	const press = (input: string, key: object = {}) =>
		captureKey(made, shown() as never, input, key as never)
	return { said, shown, open, press }
}

const file = () => readFileSync(keybindingsPath(), 'utf8')

describe('changing a shortcut', () => {
	it('replaces one binding in the file, keeping its comments, and puts it in force', () => {
		const t = host()

		t.open('chat:undo', 'set')
		t.press('u', { meta: true })

		expect(file()).toContain('"chat:undo": "meta+u" // mine')
		expect(file()).toContain('// my shortcuts')
		expect(keysOf('chat:undo')).toEqual(['meta+u'])
	})

	it('removes a binding of the person and gives the default back', () => {
		const t = host()

		t.open('chat:undo', 'remove')

		expect(file()).not.toContain('meta+y')
		expect(keysOf('chat:undo')).toContain('ctrl+_')
	})

	it('refuses a key another action has, and writes nothing', () => {
		const t = host()

		t.open('chat:stash', 'set')
		t.press('y', { meta: true })

		expect(t.shown().kind).toBe('keymap-conflict')
		expect(file()).toBe(written)
	})

	it("stays on the capture screen for the message box's own key", () => {
		const t = host()

		t.open('chat:undo', 'set')
		t.press('', { upArrow: true, ctrl: true })

		expect(t.shown()).toMatchObject({ kind: 'keymap-capture' })
		expect((t.shown() as { error?: string }).error).toContain('own key')
		expect(file()).toBe(written)
	})

	it('does not write over a change made elsewhere since the list was read', () => {
		const t = host()
		t.open('chat:undo', 'set')
		const theirs = written.replace('meta+y', 'meta+j')
		writeFileSync(keybindingsPath(), theirs)

		t.press('u', { meta: true })

		expect(t.shown().kind).toBe('keymap-conflict')
		expect(file()).toBe(theirs)
		expect(keysOf('chat:undo')).toEqual(['meta+j'])
	})
})
