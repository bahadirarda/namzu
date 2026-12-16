import { expect, it, vi } from 'vitest'
import type { LocalLibraryModel } from '../shared/model-library.js'
import { ModelLibrary } from './model-library.js'

function service(id: string, installation: LocalLibraryModel['installation']) {
	const model: LocalLibraryModel = {
		id,
		installation,
		name: id,
		description: '',
		repository: 'publisher/model',
		languages: ['en', 'tr'],
		language: 'tr',
		selected: false,
		downloadBytes: 123,
		diskBytes: null,
	}
	return {
		models: vi.fn(async () => [model]),
		install: vi.fn(async () => {}),
		uninstall: vi.fn(async () => {}),
		select: vi.fn(async () => {}),
		cancelInstall: vi.fn(),
	}
}

function library() {
	const input = service('recognizer', 'ready')
	const output = service('speaker', 'missing')
	return { input, output, models: new ModelLibrary(input, output) }
}

it('isolates the speech libraries and only passes a catalogued ID to installation', async () => {
	const { models, input, output } = library()
	expect(await models.models('stt')).toMatchObject([{ id: 'recognizer' }])
	expect(await models.models('tts')).toMatchObject([{ id: 'speaker' }])
	await models.act('tts', {
		kind: 'install',
		id: 'speaker',
		url: 'https://wrong.invalid',
		path: '/tmp/other',
	})
	expect(output.install).toHaveBeenCalledExactlyOnceWith('speaker')
	await models.act('stt', { kind: 'install', id: 'recognizer' })
	expect(input.install).not.toHaveBeenCalled()
	await models.act('tts', { kind: 'cancel' })
	expect(output.cancelInstall).toHaveBeenCalledOnce()
	expect(input.cancelInstall).not.toHaveBeenCalled()
	await models.act('stt', { kind: 'remove', id: 'recognizer' })
	expect(input.uninstall).toHaveBeenCalledExactlyOnceWith('recognizer')
	expect(output.uninstall).not.toHaveBeenCalled()
})

it('only selects an installed model in one of its advertised languages', async () => {
	const { models, input, output } = library()
	for (const language of [undefined, '', 'xx', 42, ['tr']])
		await expect(models.act('stt', { kind: 'select', id: 'recognizer', language })).rejects.toThrow(
			/language/,
		)
	await expect(
		models.act('tts', { kind: 'select', id: 'speaker', language: 'en' }),
	).rejects.toThrow(/Download/)
	expect(output.select).not.toHaveBeenCalled()
	await models.act('stt', { kind: 'select', id: 'recognizer', language: 'tr' })
	expect(input.select).toHaveBeenCalledExactlyOnceWith('recognizer', 'tr')
})

it('rejects unknown libraries, forged actions, and IDs from a different or outdated catalogue', async () => {
	const { models, input } = library()
	expect(() => models.models('computer')).toThrow(/speech library/)
	await expect(models.act('other', { kind: 'cancel' })).rejects.toThrow()
	for (const action of [
		null,
		[],
		{ kind: 'run', id: 'recognizer' },
		{ kind: 'remove', id: 'speaker' },
		{ kind: 'install', id: '../bad' },
		{ kind: 'remove', id: 'x'.repeat(181) },
	])
		await expect(models.act('stt', action)).rejects.toThrow()
	await models.models('stt')
	input.models.mockResolvedValueOnce([])
	await expect(models.act('stt', { kind: 'remove', id: 'recognizer' })).rejects.toThrow(
		/unavailable/,
	)
	expect(input.uninstall).not.toHaveBeenCalled()
	expect(input.install).not.toHaveBeenCalled()
	expect(input.cancelInstall).not.toHaveBeenCalled()
})
