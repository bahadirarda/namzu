import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LocalListeningInstallation } from './local-listening-install.js'
import { type LocalListeningOptions, LocalListeningService } from './local-listening.js'

const directories: string[] = []
afterEach(async () => {
	for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

const receipt: LocalListeningInstallation = {
	v: 1,
	files: [],
	modelRevision: 'fake',
	diskBytes: 101,
	installedAt: '2026-10-16T00:00:00.000Z',
}

/** A profile folder, which of its model folders are downloaded, and services opened over it. */
async function profile(downloaded: string[] = []) {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-stt-language-'))
	directories.push(directory)
	const folder = (id: string) =>
		id === 'whisper-turbo' ? directory : join(directory, 'library', id)
	const installed = new Set(downloaded.map(folder))
	const open = (
		languages: readonly string[],
		extra: Partial<LocalListeningOptions> = {},
	): LocalListeningService =>
		new LocalListeningService({
			directory,
			systemLanguages: async () => languages,
			readInstallation: async (dir) => (installed.has(dir) ? receipt : undefined),
			install: async ({ directory: dir }) => {
				installed.add(dir)
				return receipt
			},
			idleUnloadMs: 0,
			...extra,
		})
	const saved = async (): Promise<unknown> =>
		JSON.parse(await readFile(join(directory, 'selection.json'), 'utf8'))
	const save = (value: object) =>
		writeFile(join(directory, 'selection.json'), JSON.stringify(value))
	return { directory, open, saved, save }
}

describe('the language voice input starts in', () => {
	it.each([
		[['en-US', 'tr-TR'], 'en'],
		[['tr-TR'], 'tr'],
		[['de_DE'], 'de'],
		[['zh-Hans-CN'], 'zh'],
		[['nb-NO'], 'no'],
		// A language the model does not have is left to the model to detect.
		[['ga-IE'], 'auto'],
		[[], 'auto'],
	])('is the first language of a new profile’s computer: %j', async (languages, expected) => {
		const { open } = await profile()
		const service = open(languages)
		expect((await service.state()).language).toBe(expected)
		expect((await service.models()).find((row) => row.selected)?.language).toBe(expected)
		// A model that only hears Turkish stays Turkish.
		expect((await service.models()).find((row) => row.id === 'ufakzeka-kulak')?.language).toBe('tr')
	})

	it('is detected when the computer does not say', async () => {
		const { open } = await profile()
		const service = open([], {
			systemLanguages: async () => {
				throw new Error('unavailable')
			},
		})
		expect((await service.state()).language).toBe('auto')
	})

	it.each(['whisper-turbo', 'whisper-small'])(
		'stays Turkish where %s is downloaded and nothing was saved',
		async (model) => {
			const { open, directory } = await profile([model])
			expect((await open(['en-US']).state()).language).toBe('tr')
			await expect(readFile(join(directory, 'selection.json'), 'utf8')).rejects.toThrow()
		},
	)

	it('stays Turkish where an earlier download is damaged', async () => {
		const { open } = await profile()
		const service = open(['en-US'], {
			readInstallation: async () => {
				throw new Error('damaged')
			},
		})
		expect((await service.state()).language).toBe('tr')
	})

	it('never changes a saved choice', async () => {
		const { open, save, saved } = await profile()
		await save({ modelId: 'whisper-turbo', language: 'de' })
		const service = open(['en-US'])
		expect((await service.state()).language).toBe('de')
		await service.install()
		expect(await saved()).toEqual({ modelId: 'whisper-turbo', language: 'de' })
	})

	it('is saved with the first download, so it stays when the computer’s language changes', async () => {
		const { open, saved } = await profile()
		const service = open(['de-DE'])
		await service.install()
		expect(await saved()).toEqual({ modelId: 'whisper-turbo', language: 'de' })
		expect((await open(['fr-FR']).state()).language).toBe('de')
	})

	it('is kept when the first download is a model that only hears Turkish', async () => {
		const { open } = await profile()
		await open(['en-US']).install('ufakzeka-kulak')
		const next = open(['en-US'])
		expect((await next.state()).language).toBe('en')
	})
})
