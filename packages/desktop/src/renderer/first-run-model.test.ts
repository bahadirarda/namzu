import { describe, expect, it } from 'vitest'
import type { ScannedFolder } from '../shared/first-run-protocol.js'
import type { ProviderConnectionView } from '../shared/protocol.js'
import {
	SHOWN_FOLDERS,
	computerLine,
	connectableModels,
	consentLine,
	foldOpensByDefault,
	foldersCapLine,
	foldersFoundLabel,
	readyModels,
	recentFolderPaths,
	showsLimitsNote,
	startEnabled,
	tickedInList,
	trustButtonLabel,
} from './first-run-model.js'

const row = (over: Partial<ProviderConnectionView>): ProviderConnectionView => ({
	id: 'openai',
	label: 'OpenAI',
	state: 'not-connected',
	canSaveKey: true,
	hasSavedKey: false,
	...over,
})

describe('models', () => {
	const rows = [
		row({
			id: 'anthropic',
			label: 'Anthropic',
			state: 'connected',
			how: 'claude-sign-in',
			canSignIn: true,
		}),
		row({ id: 'codex', label: 'Codex', state: 'connected', how: 'codex-sign-in', canSignIn: true }),
		row({ id: 'ollama', label: 'Ollama', state: 'connected', how: 'local', canSaveKey: false }),
		row({ id: 'deepseek', label: 'DeepSeek', state: 'connected', how: 'saved-key' }),
		row({ id: 'google', label: 'Google' }),
		row({ id: 'lmstudio', label: 'LM Studio', canSaveKey: false }),
		row({ id: 'mistral', label: 'Mistral', state: 'unknown' }),
	]
	it('names ready rows by what a person knows them as, with a detail by how', () => {
		const ready = readyModels(rows)
		expect(ready.map((item) => item.name)).toEqual(['Claude', 'ChatGPT', 'Ollama', 'DeepSeek'])
		expect(ready.map((item) => item.detail)).toEqual([
			'Signed in on this computer.',
			'Signed in on this computer.',
			'Running on this computer.',
			'A key is saved on this computer.',
		])
		expect(ready.map((item) => item.icon)).toEqual(['anthropic', 'openai', 'local', 'deepseek'])
	})
	it('lists only what can be connected in the grid', () => {
		expect(connectableModels(rows).map((item) => item.id)).toEqual(['google'])
	})
	it('enables Start only with a ready model, and opens the fold when none is', () => {
		expect(startEnabled(rows)).toBe(true)
		expect(startEnabled([row({})])).toBe(false)
		expect(foldOpensByDefault([row({})], true)).toBe(true)
		expect(foldOpensByDefault([row({})], false)).toBe(false)
		expect(foldOpensByDefault(rows, true)).toBe(false)
	})
	it('says the usage note only for sign-ins whose limits can be read', () => {
		expect(showsLimitsNote(rows)).toBe(true)
		expect(showsLimitsNote([row({ id: 'deepseek', state: 'connected', how: 'saved-key' })])).toBe(
			false,
		)
	})
})

describe('folders', () => {
	const now = Date.UTC(2026, 11, 8)
	const day = 86_400_000
	const folder = (name: string, ago: number, remote?: string): ScannedFolder => ({
		path: `/w/${name}`,
		display: `~/w/${name}`,
		name,
		lastUsedAt: now - ago * day,
		count: 1,
		...(remote ? { remote } : {}),
	})
	const list = [
		folder('a', 2, 'x/a'),
		folder('b', 3),
		folder('c', 40, 'x/c'),
		folder('d', 10, 'x/d'),
	]
	it('selects recent folders that have a remote', () => {
		expect(recentFolderPaths(list, now)).toEqual(['/w/a', '/w/d'])
	})
	it('keeps only ticked folders that are still in the list, in list order', () => {
		expect(tickedInList(list, new Set(['/w/d', '/w/gone', '/w/a']))).toEqual(['/w/a', '/w/d'])
	})
	it('words counts', () => {
		expect(foldersFoundLabel(1)).toBe('1 folder found')
		expect(foldersFoundLabel(6)).toBe('6 folders found')
		expect(trustButtonLabel(1)).toBe('Trust and add 1 folder')
		expect(trustButtonLabel(3)).toBe('Trust and add 3 folders')
		expect(foldersCapLine(SHOWN_FOLDERS)).toBeUndefined()
		expect(foldersCapLine(SHOWN_FOLDERS + 5)).toBe(
			`Showing the ${SHOWN_FOLDERS} most recent of ${SHOWN_FOLDERS + 5}.`,
		)
	})
	it('takes the product name as given', () => {
		expect(consentLine('Acme')).toContain('Trusting a folder lets Acme read and change files')
		expect(computerLine(' STUDIO ')).toBe('Setting up STUDIO.')
		expect(computerLine('')).toBe('Setting up this computer.')
	})
})
