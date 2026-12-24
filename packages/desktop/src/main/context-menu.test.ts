import { describe, expect, it, vi } from 'vitest'
import {
	type ContextMenuParams,
	type PageMenuContents,
	type PageMenuItem,
	type PageMenuParams,
	buildContextMenuTemplate,
	buildPageMenu,
} from './context-menu.js'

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

describe('buildPageMenu', () => {
	const page: PageMenuParams = { ...base, srcURL: '' }
	const contents = (): PageMenuContents => ({
		replaceMisspelling: vi.fn(),
		session: { addWordToSpellCheckerDictionary: vi.fn() },
		showDefinitionForSelection: vi.fn(),
		copyImageAt: vi.fn(),
		downloadURL: vi.fn(),
		undo: vi.fn(),
		redo: vi.fn(),
		cut: vi.fn(),
		copy: vi.fn(),
		paste: vi.fn(),
		selectAll: vi.fn(),
	})
	const options = (saves = true) => ({
		contents: contents(),
		spellcheck: true,
		mac: true,
		saves,
		openInTab: vi.fn(),
		openOutside: vi.fn(),
		copyText: vi.fn(),
	})
	const labels = (items: PageMenuItem[]) =>
		items.map((entry) => ('label' in entry ? entry.label : '-'))
	const press = (items: PageMenuItem[], label: string) => {
		for (const entry of items) if ('label' in entry && entry.label === label) entry.click()
	}

	it('offers copy and select all on plain page', () => {
		expect(labels(buildPageMenu(page, options()))).toEqual(['Copy', '-', 'Select all'])
	})

	it('offers a link and a picture what can be done with them', () => {
		const chosen = options()
		const items = buildPageMenu(
			{
				...page,
				linkURL: 'http://localhost:3000/next',
				srcURL: 'http://localhost:3000/a.png',
				mediaType: 'image',
				hasImageContents: true,
			},
			chosen,
		)
		expect(labels(items)).toEqual([
			'Open link in new tab',
			'Open link in default browser',
			'Copy link address',
			'-',
			'Save image as…',
			'Copy image',
			'Copy image address',
			'-',
			'Copy',
			'-',
			'Select all',
		])
		press(items, 'Save image as…')
		expect(chosen.contents.downloadURL).toHaveBeenCalledWith('http://localhost:3000/a.png')
		press(items, 'Copy link address')
		expect(chosen.copyText).toHaveBeenCalledWith('http://localhost:3000/next')
		press(items, 'Open link in new tab')
		expect(chosen.openInTab).toHaveBeenCalledWith('http://localhost:3000/next')
	})

	it('saves nothing from a tab that saves no files, and hands no other program an odd address', () => {
		const items = buildPageMenu(
			{
				...page,
				linkURL: 'file:///tmp/a.html',
				srcURL: 'http://localhost:3000/a.png',
				mediaType: 'image',
			},
			options(false),
		)
		expect(labels(items)).not.toContain('Save image as…')
		expect(labels(items)).not.toContain('Open link in default browser')
	})

	it('opens no tab for a link that names no page', () => {
		for (const linkURL of ['mailto:person@example.test', 'javascript:void(0)']) {
			const items = buildPageMenu({ ...page, linkURL }, options())
			expect(labels(items)).not.toContain('Open link in new tab')
			expect(labels(items)).toContain('Copy link address')
		}
	})

	it('has the edit lines and the spelling of a field', () => {
		const chosen = options()
		const items = buildPageMenu(
			{
				...page,
				isEditable: true,
				misspelledWord: 'helo',
				dictionarySuggestions: ['hello'],
				selectionText: 'helo',
				editFlags: { ...flags, canCopy: true, canCut: true },
			},
			chosen,
		)
		expect(labels(items)).toEqual([
			'hello',
			'Add to dictionary',
			'-',
			'Look up',
			'-',
			'Cut',
			'Copy',
			'Paste',
			'-',
			'Select all',
		])
		press(items, 'hello')
		expect(chosen.contents.replaceMisspelling).toHaveBeenCalledWith('hello')
	})
})
