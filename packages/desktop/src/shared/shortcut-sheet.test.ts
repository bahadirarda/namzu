import { describe, expect, it } from 'vitest'
import { COMMAND_IDS, commandBindings, commandPressed } from './commands.js'
import { PANE_FOCUS_ACTIONS } from './pane-keys.js'
import {
	SHORTCUT_GROUPS,
	chordKeys,
	chordSpoken,
	filterShortcutSheet,
	shortcutSheet,
} from './shortcut-sheet.js'

const fold = (text: string) => text.toLowerCase()

describe('the shortcuts sheet', () => {
	it('lists every command once, plus the pane focus chords, in the seven groups', () => {
		const sheet = shortcutSheet('linux')
		expect(sheet.map(({ group }) => group)).toEqual([...SHORTCUT_GROUPS])
		const ids = sheet.flatMap(({ rows }) => rows.map((row) => row.id))
		expect(new Set(ids).size).toBe(ids.length)
		for (const id of COMMAND_IDS) expect(ids).toContain(id)
		for (const action of PANE_FOCUS_ACTIONS) expect(ids).toContain(action.id)
		// The two clicks on a sidebar row that split or open a window have no command.
		for (const id of ['split-click', 'window-click']) expect(ids).toContain(id)
		// Sending from the start screen and staying follows the queue key, so it has no command either.
		expect(ids).toContain('send-and-stay')
		expect(ids).toHaveLength(COMMAND_IDS.length + PANE_FOCUS_ACTIONS.length + 3)
	})

	it('shows the same bindings the keys use, with the person’s own changes', () => {
		for (const mac of [false, true]) {
			const sheet = shortcutSheet(mac ? 'darwin' : 'linux', { 'toggle-sidebar': 'Alt+S' })
			const rows = new Map(sheet.flatMap(({ rows }) => rows).map((row) => [row.id, row]))
			expect(rows.get('toggle-sidebar')?.chords).toEqual([
				chordKeys('Alt+S', mac ? 'darwin' : 'linux'),
			])
			for (const id of COMMAND_IDS) {
				if (id === 'toggle-sidebar') continue
				expect(rows.get(id)?.chords).toEqual(
					commandBindings(id, mac, undefined, true).map((binding) =>
						chordKeys(binding, mac ? 'darwin' : 'linux'),
					),
				)
			}
		}
	})

	it('names the key that sends and stays as the message box reads it', () => {
		const chords = (...args: Parameters<typeof shortcutSheet>) =>
			shortcutSheet(...args)
				.flatMap(({ rows }) => rows)
				.find((item) => item.id === 'send-and-stay')?.chords
		expect(chords('darwin')).toEqual([chordKeys('Super+Enter', 'darwin')])
		expect(chords('win32')).toEqual([chordKeys('Ctrl+Enter', 'win32')])
		expect(chords('linux', undefined, { enter: 'always' })).toEqual([
			chordKeys('Ctrl+Alt+Shift+Enter', 'linux'),
		])
		expect(chords('linux', { 'queue-message': '' })).toEqual([])
	})

	it('shows an unbound command as having no chord', () => {
		const row = shortcutSheet('linux', { 'toggle-sidebar': '' })
			.flatMap(({ rows }) => rows)
			.find((item) => item.id === 'toggle-sidebar')
		expect(row?.chords).toEqual([])
	})

	it('opens on the slash key with the platform modifier', () => {
		const key = (over: object) => ({
			code: 'Slash',
			key: '/',
			ctrlKey: false,
			altKey: false,
			shiftKey: false,
			metaKey: false,
			...over,
		})
		expect(commandPressed('shortcuts-sheet', key({ ctrlKey: true }), false)).toBe(true)
		expect(commandPressed('shortcuts-sheet', key({ metaKey: true }), true)).toBe(true)
		// A layout that types the slash with Shift.
		expect(
			commandPressed(
				'shortcuts-sheet',
				key({ code: 'Digit7', ctrlKey: true, shiftKey: true }),
				false,
			),
		).toBe(true)
		expect(commandPressed('shortcuts-sheet', key({}), false)).toBe(false)
		expect(chordKeys(commandBindings('shortcuts-sheet', false)[0] ?? '', 'win32')).toEqual([
			'Ctrl',
			'/',
		])
		expect(chordKeys(commandBindings('shortcuts-sheet', true)[0] ?? '', 'darwin')).toEqual([
			'⌘',
			'/',
		])
	})

	it('writes keys the way each platform does', () => {
		expect(chordKeys('Ctrl+Shift+T', 'win32')).toEqual(['Ctrl', 'Shift', 'T'])
		expect(chordKeys('Shift+Super+T', 'win32')).toEqual(['Shift', 'Windows', 'T'])
		expect(chordKeys('Shift+Super+T', 'linux')).toEqual(['Shift', 'Super', 'T'])
		expect(chordKeys('Ctrl+Alt+Shift+Super+K', 'darwin')).toEqual(['⌃', '⌥', '⇧', '⌘', 'K'])
		expect(chordKeys('Alt+Up', 'linux')).toEqual(['Alt', '↑'])
		expect(chordKeys('Escape', 'darwin')).toEqual(['Esc'])
		expect(chordSpoken(['⌘', '⇧', 'K'], 'darwin')).toBe('Command Shift K')
		expect(chordSpoken(['Ctrl', 'K'], 'win32')).toBe('Ctrl plus K')
	})

	it('searches names, groups and keys, and drops empty groups', () => {
		const sheet = shortcutSheet('win32')
		const names = (query: string) =>
			filterShortcutSheet(sheet, query, fold).flatMap(({ rows }) => rows.map((row) => row.label))
		expect(names('sidebar')).toEqual(['Toggle sidebar'])
		expect(names('ctrl shift t')).toContain('Reopen closed tab')
		expect(filterShortcutSheet(sheet, 'composer', fold).map(({ group }) => group)).toContain(
			'Composer',
		)
		expect(filterShortcutSheet(sheet, 'zzzz', fold)).toEqual([])
		expect(filterShortcutSheet(sheet, '  ', fold)).toHaveLength(SHORTCUT_GROUPS.length)
	})
})
