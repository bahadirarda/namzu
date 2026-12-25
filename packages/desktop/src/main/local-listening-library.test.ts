import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LISTENING_MODELS } from './local-listening-assets.js'
import type { LocalListeningInstallation } from './local-listening-install.js'
import { LocalListeningService } from './local-listening.js'

const directories: string[] = []
afterEach(async () => {
	for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function setup() {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-stt-library-'))
	directories.push(directory)
	const receipt: LocalListeningInstallation = {
		v: 1,
		files: [],
		modelRevision: 'fake',
		diskBytes: 101,
		installedAt: new Date().toISOString(),
	}
	const installed = new Set([directory])
	const readInstallation = vi.fn(async (dir: string) => (installed.has(dir) ? receipt : undefined))
	const install = vi.fn(async ({ directory: dir }: { directory: string }) => {
		installed.add(dir)
		return receipt
	})
	const uninstall = vi.fn(async (dir: string) => {
		installed.delete(dir)
	})
	const dispose = vi.fn(async () => {})
	const createEngine = vi.fn(() => ({
		openVad: async () => ({
			feed: async () => ({ detected: false, segments: [] }),
			flush: async () => ({ detected: false, segments: [] }),
			close: vi.fn(),
		}),
		warmRecognizer: vi.fn(async () => {}),
		transcribe: async () => 'hello',
		dispose,
		unloadRecognizer: async () => {},
	}))
	const load = () =>
		new LocalListeningService({
			directory,
			install,
			uninstall,
			readInstallation,
			createEngine,
			idleUnloadMs: 0,
		})
	return { directory, load, service: load(), install, uninstall, createEngine, dispose }
}

it('publishes only stable catalog entries, each with its own complete set of pinned assets', async () => {
	const { service, install, createEngine } = await setup()
	const rows = await service.models()
	expect(rows.filter((row) => row.selected).map((row) => row.id)).toEqual(['whisper-turbo'])
	expect(rows.find((row) => row.selected)).toMatchObject({ language: 'tr', installation: 'ready' })
	expect(rows.find((row) => row.id === 'whisper-small')?.languages).toEqual(
		expect.arrayContaining(['auto', 'tr', 'en', 'de']),
	)
	expect(rows.find((row) => row.id === 'whisper-base-tr')?.languages).toEqual(['tr'])
	expect(rows.find((row) => row.id === 'ufakzeka-kulak')?.downloadBytes).toBe(43_634_236)
	expect(install).not.toHaveBeenCalled()
	expect(createEngine).not.toHaveBeenCalled()
	for (const model of LISTENING_MODELS) {
		expect(model.revision).toMatch(/^[a-f0-9]{40}$/)
		expect(model.assets.map(({ role }) => role)).toEqual(
			expect.arrayContaining(['encoder', 'decoder', 'tokens', 'voiceActivity']),
		)
		for (const file of model.assets) {
			expect(file.sha256).toMatch(/^[a-f0-9]{64}$/)
			expect(file.name).not.toMatch(/[\\/]/)
			if (file.role !== 'voiceActivity')
				expect(file.url).toContain(`/${model.repository}/resolve/${model.revision}/`)
		}
	}
})

it('ignores a late warmup from a previously selected model', async () => {
	const { service, createEngine, dispose } = await setup()
	await service.install('whisper-small')
	const signal = new AbortController().signal
	const vad = await service.openVad()
	vad.close()
	let finish!: () => void
	const previous = createEngine.mock.results[0]?.value
	previous.warmRecognizer.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			finish = resolve
		}),
	)
	const warm = service.warmRecognizer(signal)
	await service.select('whisper-small', 'auto')
	expect(dispose).toHaveBeenCalledOnce()
	finish()
	await warm
	await service.warmRecognizer(signal)
	expect(createEngine).toHaveBeenCalledTimes(2)
	expect(createEngine.mock.results[1]?.value.warmRecognizer).toHaveBeenCalledOnce()
	await service.dispose()
})

it('keeps Turbo installed when downloading, switching language, restarting and removing another model', async () => {
	const { directory, service, load, createEngine, dispose, install, uninstall } = await setup()
	const signal = new AbortController().signal
	await service.transcribe(new Float32Array(16), signal)
	await service.install('whisper-small')
	expect(install).toHaveBeenCalledWith(
		expect.objectContaining({ directory: join(directory, 'library', 'whisper-small') }),
	)
	expect((await service.state()).modelId).toBe('whisper-turbo')
	expect(dispose).not.toHaveBeenCalled()
	await service.select('whisper-small', 'auto')
	expect(dispose).toHaveBeenCalledOnce()
	await service.transcribe(new Float32Array(16), signal)
	expect(createEngine).toHaveBeenLastCalledWith(
		expect.objectContaining({
			encoder: join(directory, 'library', 'whisper-small', 'models', 'small-encoder.int8.onnx'),
		}),
		'auto',
	)
	await service.select('whisper-small', 'de')
	await service.dispose()
	const restarted = load()
	expect(await restarted.state()).toMatchObject({
		modelId: 'whisper-small',
		language: 'de',
		installation: 'ready',
	})
	await restarted.select('whisper-turbo', 'en')
	await restarted.uninstall('whisper-small')
	expect(uninstall).toHaveBeenCalledWith(
		join(directory, 'library', 'whisper-small'),
		expect.any(Array),
	)
	expect(await restarted.state()).toMatchObject({
		modelId: 'whisper-turbo',
		language: 'en',
		installation: 'ready',
	})
})

it('supplies separate TDT files and never sends unsupported languages into the worker', async () => {
	const { service, install, createEngine } = await setup()
	await expect(service.install('../../models')).rejects.toThrow(/library/)
	await expect(service.select('ufakzeka-kulak', 'tr')).rejects.toThrow(/download/)
	expect(install).not.toHaveBeenCalled()
	await service.install('ufakzeka-kulak')
	await expect(service.select('ufakzeka-kulak', 'auto')).rejects.toThrow(/language/)
	const stream = await service.openVad()
	await expect(service.select('ufakzeka-kulak')).rejects.toThrow(/Stop voice/)
	stream.close()
	await service.select('ufakzeka-kulak')
	await service.transcribe(new Float32Array(16), new AbortController().signal)
	expect(createEngine).toHaveBeenLastCalledWith(
		expect.objectContaining({ joiner: expect.stringContaining('joiner.int8.onnx') }),
		'tr',
	)
})

it('leaves the working installation untouched if a new download or preference write fails', async () => {
	const { service, directory, install, dispose } = await setup()
	install.mockRejectedValueOnce(new Error('network lost'))
	await service.install('whisper-base')
	expect((await service.models()).find(({ id }) => id === 'whisper-base')?.installation).toBe(
		'failed',
	)
	await service.install('whisper-base')
	await service.transcribe(new Float32Array(2), new AbortController().signal)
	await mkdir(join(directory, 'selection.json'))
	await expect(service.select('whisper-base', 'auto')).rejects.toThrow(/could not be saved/)
	expect(await service.state()).toMatchObject({
		modelId: 'whisper-turbo',
		installation: 'ready',
		language: 'tr',
		engine: 'ready',
	})
	expect(dispose).not.toHaveBeenCalled()
})

it('ignores local preferences with invalid names or unsupported language codes', async () => {
	const { directory, load, service } = await setup()
	await service.state()
	for (const selection of [
		{ modelId: '../../escape', language: 'tr' },
		{ modelId: 'whisper-base-tr', language: 'en' },
	]) {
		await writeFile(join(directory, 'selection.json'), JSON.stringify(selection))
		expect(await load().state()).toMatchObject({ modelId: 'whisper-turbo', language: 'tr' })
	}
})
