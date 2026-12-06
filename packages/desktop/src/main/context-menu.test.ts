import { describe, expect, it } from 'vitest'
import { type ContextMenuParams, buildContextMenuTemplate } from './context-menu.js'

const flags = {
	canUndo: false,
	canRedo: false,
	canCut: false,
	canCopy: false,
	canPaste: true,
	canSelectAll: true,
}
const base: ContextMenuParams = {
	isEditable: false,
	selectionText: '',
	linkURL: '',
	mediaType: 'none',
	x: 4,
	y: 5,
	misspelledWord: '',
	dictionarySuggestions: [],
	editFlags: flags,
}
const on = { spellcheck: true }
const roles = (t: ReturnType<typeof buildContextMenuTemplate>) =>
	t.map((e) => ('role' in e ? e.role : 'type' in e ? '-' : e.action))

describe('buildContextMenuTemplate', () => {
	it('shows the standard edit menu in a field, enabled by the edit flags', () => {
		const t = buildContextMenuTemplate(
			{ ...base, isEditable: true, editFlags: { ...flags, canCut: true, canCopy: true } },
			on,
		)
		expect(roles(t)).toEqual([
			'undo',
			'redo',
			'-',
			'cut',
			'copy',
			'paste',
			'pasteAndMatchStyle',
			'-',
			'selectAll',
		])
		const enabled = Object.fromEntries(t.flatMap((e) => ('role' in e ? [[e.role, e.enabled]] : [])))
		expect(enabled).toMatchObject({ undo: false, redo: false, cut: true, copy: true, paste: true })
	})

	it('greys Paste when the clipboard has nothing to paste', () => {
		const t = buildContextMenuTemplate(
			{ ...base, isEditable: true, editFlags: { ...flags, canPaste: false } },
			on,
		)
		expect(t.find((e) => 'role' in e && e.role === 'paste')).toMatchObject({ enabled: false })
	})

	it('offers only Copy for a selection outside a field', () => {
		const t = buildContextMenuTemplate(
			{ ...base, selectionText: 'hello', editFlags: { ...flags, canCopy: true } },
			on,
		)
		expect(t).toEqual([{ role: 'copy', enabled: true }])
	})

	it('is empty on plain page space', () => {
		expect(buildContextMenuTemplate(base, on)).toEqual([])
	})

	it('lists suggestions and Add to dictionary first for a misspelled word', () => {
		const t = buildContextMenuTemplate(
			{
				...base,
				isEditable: true,
				misspelledWord: 'helo',
				dictionarySuggestions: ['hello', 'help', 'halo', 'hero', 'held', 'helot'],
			},
			on,
		)
		expect(roles(t).slice(0, 7)).toEqual([
			'replace-misspelling',
			'replace-misspelling',
			'replace-misspelling',
			'replace-misspelling',
			'replace-misspelling',
			'add-to-dictionary',
			'-',
		])
	})

	it('skips spelling entries when the spell checker is off', () => {
		const t = buildContextMenuTemplate(
			{ ...base, isEditable: true, misspelledWord: 'helo', dictionarySuggestions: ['hello'] },
			{ spellcheck: false },
		)
		expect(roles(t)).not.toContain('add-to-dictionary')
	})

	it('offers link actions for a link', () => {
		const t = buildContextMenuTemplate({ ...base, linkURL: 'https://example.com/' }, on)
		expect(roles(t)).toEqual(['open-link', 'copy-link'])
	})

	it('offers Copy image for an image', () => {
		const t = buildContextMenuTemplate({ ...base, mediaType: 'image', hasImageContents: true }, on)
		expect(t).toEqual([{ action: 'copy-image', label: 'Copy image', x: 4, y: 5, enabled: true }])
	})
})
