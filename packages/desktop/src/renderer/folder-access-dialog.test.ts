import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FolderAccessDialog, folderAccessCopy, splitDetailLine } from './folder-access-dialog.js'

describe('folderAccessCopy', () => {
	it('names the whole-drive risk and offers a way out', () => {
		const copy = folderAccessCopy('C:\\', 'drive')
		expect(copy.description).toContain('your whole drive')
		expect(copy.description).toContain('read every file under it and run commands there')
		expect(copy.description).not.toContain('engine')
		expect(copy.description).toContain('Prefer a project folder')
		expect([copy.confirm, copy.cancel]).toEqual(['Allow anyway', 'Choose another folder'])
	})
	it('words each broad kind', () => {
		expect(folderAccessCopy('x', 'home').title).toContain('home folder')
		expect(folderAccessCopy('x', 'system').title).toContain('system folder')
	})
	it('keeps the ordinary review wording', () => {
		const copy = folderAccessCopy('fixture')
		expect(copy.title).toBe('Work in \u201cfixture\u201d?')
		expect([copy.confirm, copy.cancel]).toEqual(['Allow folder access', 'Cancel'])
	})
	it('asks "Trust this folder?" and names what was found when settings can run code', () => {
		const copy = folderAccessCopy(
			'risky-app',
			undefined,
			['a Namzu settings file that can start programs', '2 tools it can start (MCP servers)'],
			undefined,
			[{ label: '2 tools it can start (MCP servers)', lines: ['files: npx -y files-server'] }],
		)
		expect(copy.title).toBe('Trust this folder?')
		expect(copy.description).toContain('read, edit and run files in \u201crisky-app\u201d')
		expect(copy.description).toContain('start programs on their own')
		expect(copy.description).not.toMatch(/engine|model request/)
		expect(copy.items).toEqual([
			'a Namzu settings file that can start programs',
			'2 tools it can start (MCP servers)',
		])
		expect(copy.details).toEqual([
			{ label: '2 tools it can start (MCP servers)', lines: ['files: npx -y files-server'] },
		])
		expect([copy.confirm, copy.cancel]).toEqual(['Trust and open', 'Cancel'])
	})
	it('keeps the broad caution ahead of the settings wording', () => {
		expect(folderAccessCopy('x', 'drive', ['hooks']).title).toContain('whole drive')
	})
	it('treats an empty list as an ordinary folder', () => {
		expect(folderAccessCopy('x', undefined, []).title).toBe('Work in \u201cx\u201d?')
	})
})

describe('folderAccessCopy for a folder that was just picked', () => {
	const sentence = 'Namzu and the AI tool you chose can read, write or run files in this folder.'
	it('asks to trust the folder while it is still being checked', () => {
		const copy = folderAccessCopy(
			'app',
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			'checking',
		)
		expect(copy.title).toBe('Trust this folder?')
		expect(copy.description).toContain(sentence)
		expect([copy.confirm, copy.cancel]).toEqual(['Trust this folder', 'Cancel'])
		expect(copy.note).toBeUndefined()
	})
	it('says plainly when the check failed, and when it found nothing', () => {
		const failed = folderAccessCopy(
			'app',
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			'failed',
		)
		expect(failed.note).toContain('could not check this folder')
		const none = folderAccessCopy('app', undefined, [], undefined, undefined, undefined, 'done')
		expect(none.note).toContain('Nothing in this folder starts programs by itself.')
		const partial = folderAccessCopy('app', undefined, [], undefined, undefined, true, 'done')
		expect(partial.note).toContain('may be incomplete')
	})
	it('lists what the folder would run, behind the same Trust button', () => {
		const copy = folderAccessCopy(
			'app',
			undefined,
			['1 hook from the project'],
			undefined,
			undefined,
			undefined,
			'done',
		)
		expect(copy.items).toEqual(['1 hook from the project'])
		expect(copy.description).toContain('start programs on their own')
		expect(copy.confirm).toBe('Trust this folder')
	})
	it('keeps the broad caution', () => {
		expect(
			folderAccessCopy('C:\\', 'drive', [], undefined, undefined, undefined, 'done').title,
		).toContain('whole drive')
	})
})

describe('FolderAccessDialog', () => {
	it('renders as nothing outside a browser (portal) without throwing', () => {
		const html = renderToStaticMarkup(
			createElement(FolderAccessDialog, {
				name: 'fixture',
				path: 'C:\\work\\fixture',
				broad: 'drive',
				onConfirm: async () => undefined,
				onCancel: () => undefined,
				onClose: () => undefined,
				returnFocus: () => null,
			}),
		)
		expect(typeof html).toBe('string')
	})
})

describe('folderAccessCopy for changed settings', () => {
	it('names what changed since the folder was trusted', () => {
		const copy = folderAccessCopy('docs', undefined, undefined, [
			'hooks changed',
			'plugin a.js added',
		])
		expect(copy.title).toBe('Trust this folder?')
		expect(copy.description).toContain('\u201cdocs\u201d changed since you last trusted it')
		expect(copy.items).toEqual(['hooks changed', 'plugin a.js added'])
		expect(copy.confirm).toBe('Trust and open')
	})
})

describe('splitDetailLine', () => {
	it('turns "Name: value" into a labelled field and leaves other lines whole', () => {
		expect(splitDetailLine('Enabled: off')).toEqual({ name: 'Enabled', value: 'off' })
		expect(splitDetailLine('pre tool use: curl a: b')).toEqual({
			name: 'pre tool use',
			value: 'curl a: b',
		})
		expect(splitDetailLine('npx -y files-server')).toEqual({ value: 'npx -y files-server' })
		expect(splitDetailLine('…and 3 more')).toEqual({ value: '…and 3 more' })
	})
})

describe('folderAccessCopy when the engine could not list the hooks', () => {
	it('says in one line that the list may be incomplete, and only then', () => {
		const items = ['a Namzu settings file that can start programs']
		const sure = folderAccessCopy('app', undefined, items)
		const unsure = folderAccessCopy('app', undefined, items, undefined, undefined, true)
		expect(sure.note).not.toContain('incomplete')
		expect(unsure.note).toContain('This list may be incomplete')
		expect(unsure.note?.startsWith(sure.note as string)).toBe(true)
		const changed = folderAccessCopy(
			'app',
			undefined,
			undefined,
			['hooks changed'],
			undefined,
			true,
		)
		expect(changed.note).toContain('This list may be incomplete')
	})
})
