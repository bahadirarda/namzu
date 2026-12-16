import { mkdir, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LOCAL_SPEECH_LANGUAGES, localSpeechEngine } from '../shared/local-speech-protocol.js'
import {
	EMA_MODEL_FILES,
	EMA_MODEL_REVISION,
	EMA_SOURCE_REVISION,
	LOCAL_SPEECH_WORKER_SOURCE,
} from './local-speech-assets.js'
import {
	LOCAL_SPEECH_WORKER_SHA256,
	type LocalSpeechInstallation,
	bundledLocalSpeechPython,
	copyVisualCRuntimeIntoTorch,
	installLocalSpeech,
	localSpeechContainsPath,
	localSpeechRuntimePaths,
	readLocalSpeechInstallation,
	windowsRuntimeRequirements,
} from './local-speech-install.js'
import { LocalSpeechInstallShutdownError } from './local-speech-process.js'
import { piperWheel, speechVoice } from './local-speech-voices.js'
import { tmpRoot } from './test-temp-root.js'

const directories: string[] = []
afterEach(async () => {
	for (const directory of directories.splice(0))
		await rm(directory, { recursive: true, force: true })
})
function directory(): string {
	const result = tmpRoot('namzu-speech-install-')
	directories.push(result)
	return result
}
async function installedFixture() {
	const root = directory()
	const receipt: LocalSpeechInstallation = {
		v: 1,
		modelRevision: EMA_MODEL_REVISION,
		sourceRevision: EMA_SOURCE_REVISION,
		engineVersion: '1.0.1',
		runtimeDirectory: 'runtime-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
		workerSha256: LOCAL_SPEECH_WORKER_SHA256,
		runtimeDownloadBytes: 150_000_000,
		diskBytes: 500_000_000,
		installedAt: '2026-10-07T00:00:00.000Z',
	}
	const paths = localSpeechRuntimePaths(root, receipt.runtimeDirectory)
	await mkdir(join(paths.runtime, 'venv', process.platform === 'win32' ? 'Scripts' : 'bin'), {
		recursive: true,
	})
	await mkdir(paths.models)
	await writeFile(paths.python, 'fixture; never executed')
	await writeFile(paths.worker, LOCAL_SPEECH_WORKER_SOURCE)
	// Sparse placeholders exercise metadata inspection without downloading, loading or unpickling models.
	for (const model of EMA_MODEL_FILES) {
		const file = await open(join(paths.models, model.name), 'w')
		await file.truncate(model.bytes)
		await file.close()
	}
	await writeFile(join(root, 'installation.json'), JSON.stringify(receipt))
	return { root, receipt, paths }
}

it('inspects only the exact pinned worker and model metadata without launching Python or accessing the network', async () => {
	const { root, receipt } = await installedFixture()
	expect(await readLocalSpeechInstallation(root)).toEqual(receipt)
	const run = vi.fn()
	const network = vi.fn()
	expect(await installLocalSpeech({ directory: root, run, fetch: network })).toEqual(receipt)
	expect(run).not.toHaveBeenCalled()
	expect(network).not.toHaveBeenCalled()
})

it('refuses an altered worker or revision and does not execute an integrity-failed installation', async () => {
	const { root, receipt, paths } = await installedFixture()
	await writeFile(paths.worker, `${LOCAL_SPEECH_WORKER_SOURCE}\n# altered`)
	await expect(readLocalSpeechInstallation(root)).rejects.toThrow('The downloaded voice is damaged')
	const run = vi.fn()
	await expect(installLocalSpeech({ directory: root, run })).rejects.toThrow(
		'The downloaded voice is damaged',
	)
	expect(run).not.toHaveBeenCalled()
	await writeFile(
		join(root, 'installation.json'),
		JSON.stringify({ ...receipt, modelRevision: 'main' }),
	)
	await expect(readLocalSpeechInstallation(root)).rejects.toThrow('The saved voice is incomplete')
})

it('rejects old Python before downloading or creating an installed runtime', async () => {
	const root = directory()
	const run = vi.fn().mockResolvedValue(JSON.stringify({ major: 3, minor: 10 }))
	const network = vi.fn()
	await expect(
		installLocalSpeech({
			directory: root,
			python: { program: '/trusted/python', args: ['-3'] },
			run,
			fetch: network,
		}),
	).rejects.toThrow('Python 3.11 to 3.14')
	expect(run).toHaveBeenCalledTimes(1)
	expect(run.mock.calls[0]?.[0]).toBe('/trusted/python')
	expect(run.mock.calls[0]?.[1]).toContain('-I')
	expect(network).not.toHaveBeenCalled()
	await expect(readFile(join(root, 'installation.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('confines serialized runtime paths and rejects foreign or malformed receipt metrics', async () => {
	const root = directory()
	for (const path of [
		'../foreign',
		'/absolute',
		'runtime-------------------------------------',
		'runtime-../',
	])
		expect(() => localSpeechRuntimePaths(root, path)).toThrow('The saved voice is incomplete')
	expect(localSpeechContainsPath(root, join(root, 'runtime-one', 'worker.py'))).toBe(true)
	expect(localSpeechContainsPath(root, root)).toBe(false)
	expect(localSpeechContainsPath(root, join(root, '..', 'worker.py'))).toBe(false)
	const fixture = await installedFixture()
	await writeFile(
		join(fixture.root, 'installation.json'),
		JSON.stringify({ ...fixture.receipt, diskBytes: -1 }),
	)
	await expect(readLocalSpeechInstallation(fixture.root)).rejects.toThrow(
		'The saved voice is incomplete',
	)
})

it.each(['real', 'linked'])(
	'rolls back a failed runtime through a %s directory and preserves existing data',
	async (spelling) => {
		const root = directory()
		const previous = join(root, 'runtime-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
		await mkdir(previous)
		await writeFile(join(previous, 'keep.txt'), 'existing user installation')
		await writeFile(join(root, 'settings.json'), '{"enabled":false}')
		const installDirectory = spelling === 'linked' ? join(directory(), 'voice') : root
		if (spelling === 'linked')
			await symlink(root, installDirectory, process.platform === 'win32' ? 'junction' : 'dir')
		const run = vi.fn(async (_program: string, args: string[]) => {
			if (args.includes('-c')) return JSON.stringify({ major: 3, minor: 14 })
			const destination = args.at(-1)!
			await mkdir(join(destination, 'nested'), { recursive: true })
			await writeFile(
				join(destination, 'nested', 'temporary.txt'),
				'created by this failed install',
			)
			throw new Error('test installer failure')
		})
		await expect(
			installLocalSpeech({
				directory: installDirectory,
				python: { program: '/trusted/python' },
				run,
			}),
		).rejects.toThrow('test installer failure')
		expect((await readdir(root)).sort()).toEqual([
			'runtime-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
			'settings.json',
		])
		expect(await readFile(join(previous, 'keep.txt'), 'utf8')).toBe('existing user installation')
		expect(await readFile(join(root, 'settings.json'), 'utf8')).toBe('{"enabled":false}')
		await expect(readFile(join(root, 'installation.json'))).rejects.toMatchObject({
			code: 'ENOENT',
		})
	},
)

it('refuses cleanup through an unexpected symlink and preserves the linked external file', async () => {
	const root = directory()
	const external = directory()
	await writeFile(join(external, 'keep.txt'), 'outside owned runtime')
	const run = vi.fn(async (_program: string, args: string[]) => {
		if (args.includes('-c')) return JSON.stringify({ major: 3, minor: 14 })
		const destination = args.at(-1)!
		await mkdir(destination)
		await symlink(
			external,
			join(destination, 'unexpected-link'),
			process.platform === 'win32' ? 'junction' : 'dir',
		)
		throw new Error('test installer failure')
	})
	await expect(
		installLocalSpeech({ directory: root, python: { program: '/trusted/python' }, run }),
	).rejects.toThrow('partial files couldn’t be removed')
	expect(await readFile(join(external, 'keep.txt'), 'utf8')).toBe('outside owned runtime')
	expect((await readdir(root)).filter((name) => name.startsWith('runtime-'))).toHaveLength(1)
})

it('preserves the incomplete runtime when installer process closure is unconfirmed', async () => {
	const root = directory()
	const failure = new LocalSpeechInstallShutdownError()
	const run = vi.fn(async (_program: string, args: string[]) => {
		if (args.includes('-c')) return JSON.stringify({ major: 3, minor: 14 })
		const destination = args.at(-1)!
		await mkdir(destination)
		await writeFile(join(destination, 'still-owned.txt'), 'a live process may still use this file')
		throw failure
	})
	await expect(
		installLocalSpeech({ directory: root, python: { program: '/trusted/python' }, run }),
	).rejects.toBe(failure)
	const runtimes = (await readdir(root)).filter((name) => name.startsWith('runtime-'))
	expect(runtimes).toHaveLength(1)
	expect(await readFile(join(root, runtimes[0]!, 'venv', 'still-owned.txt'), 'utf8')).toBe(
		'a live process may still use this file',
	)
	await expect(readFile(join(root, 'installation.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('prefers the interpreter bundled under resources and ignores a directory or a missing one', async () => {
	const resources = directory()
	expect(await bundledLocalSpeechPython(resources, 'win32')).toBeUndefined()
	expect(await bundledLocalSpeechPython(undefined, 'win32')).toBeUndefined()
	await mkdir(join(resources, 'python', 'python.exe'), { recursive: true })
	expect(await bundledLocalSpeechPython(resources, 'win32')).toBeUndefined()
	const other = directory()
	await mkdir(join(other, 'python'))
	await writeFile(join(other, 'python', 'python.exe'), 'fixture; never executed')
	expect(await bundledLocalSpeechPython(other, 'win32')).toEqual({
		program: join(other, 'python', 'python.exe'),
		args: [],
	})
	await mkdir(join(other, 'python', 'bin'))
	await writeFile(join(other, 'python', 'bin', 'python3'), 'fixture; never executed')
	expect(await bundledLocalSpeechPython(other, 'linux')).toEqual({
		program: join(other, 'python', 'bin', 'python3'),
		args: [],
	})
})

it('looks at the document runtime first and keeps the older folder as the fallback', async () => {
	const resources = directory()
	await mkdir(join(resources, 'python', 'bin'), { recursive: true })
	await writeFile(join(resources, 'python', 'bin', 'python3'), 'fixture; never executed')
	expect(await bundledLocalSpeechPython(resources, 'linux')).toEqual({
		program: join(resources, 'python', 'bin', 'python3'),
		args: [],
	})
	const runtime = join(resources, 'runtime', 'python', 'python', 'bin')
	await mkdir(runtime, { recursive: true })
	await writeFile(join(runtime, 'python3'), 'fixture; never executed')
	expect(await bundledLocalSpeechPython(resources, 'linux')).toEqual({
		program: join(runtime, 'python3'),
		args: [],
	})
})

it('asks for the Visual C++ runtime wheel on Windows only, pinned', () => {
	expect(windowsRuntimeRequirements('win32')).toEqual(['msvc-runtime==14.44.35112'])
	expect(windowsRuntimeRequirements('linux')).toEqual([])
	expect(windowsRuntimeRequirements('darwin')).toEqual([])
})

it('copies only the runtime DLLs from the venv Scripts folder into torch lib', async () => {
	const venv = tmpRoot('namzu-vc-')
	try {
		await mkdir(join(venv, 'Scripts'), { recursive: true })
		await mkdir(join(venv, 'Lib', 'site-packages', 'torch', 'lib'), { recursive: true })
		for (const name of [
			'msvcp140.dll',
			'vcruntime140_1.dll',
			'vcomp140.dll',
			'python.exe',
			'pip.exe',
		])
			await writeFile(join(venv, 'Scripts', name), name)
		expect(await copyVisualCRuntimeIntoTorch(venv)).toBe(3)
		expect((await readdir(join(venv, 'Lib', 'site-packages', 'torch', 'lib'))).sort()).toEqual([
			'msvcp140.dll',
			'vcomp140.dll',
			'vcruntime140_1.dll',
		])
		expect(await copyVisualCRuntimeIntoTorch(join(venv, 'missing'))).toBe(0)
	} finally {
		await rm(venv, { recursive: true, force: true })
	}
})

it('preserves existing EMA receipts and pins every other worker to both the model and config hashes', () => {
	expect(LOCAL_SPEECH_WORKER_SHA256).toBe(
		'21b2a73dfe79ac3718bc88b25d93be5d56a17a71695682cc4e4c01eb3f4e6838',
	)
	const hashes = new Set<string>()
	for (const id of Object.keys(LOCAL_SPEECH_LANGUAGES).map(localSpeechEngine)) {
		const voice = speechVoice(id)
		expect(hashes.has(voice.workerSha256)).toBe(false)
		hashes.add(voice.workerSha256)
		for (const file of voice.files) {
			expect(file.url).toContain(
				`https://huggingface.co/${voice.repository}/resolve/${voice.modelRevision}/`,
			)
			expect(file.sha256).toMatch(/^[a-f0-9]{64}$/)
			expect(voice.worker).toContain(file.sha256)
		}
		if (id !== 'ema-lightning') {
			expect(voice.license).toContain('GPL-3.0-or-later')
			expect(voice.worker).toContain('PiperVoice.load')
			expect(voice.worker).not.toContain('torch')
			expect(voice.files.map((file) => file.name)).toEqual(['voice.onnx', 'voice.onnx.json'])
		}
	}
	for (const [os, arch] of [
		['darwin', 'arm64'],
		['win32', 'x64'],
		['linux', 'x64'],
	] as const) {
		const wheel = piperWheel(os, arch)
		expect(wheel.url).toMatch(/^https:\/\/files\.pythonhosted\.org\/.+\/piper_tts-1\.4\.2-.+\.whl$/)
		expect(wheel.sha256).toMatch(/^[a-f0-9]{64}$/)
	}
})

it('refuses a linked secondary voice folder before creating a runtime or contacting a host', async () => {
	const folder = join(directory(), 'piper-de-de-thorsten')
	const outside = directory()
	await symlink(outside, folder, process.platform === 'win32' ? 'junction' : 'dir')
	const run = vi.fn()
	const network = vi.fn()
	await expect(
		installLocalSpeech({ directory: folder, engine: 'piper-de-de-thorsten', run, fetch: network }),
	).rejects.toThrow('damaged')
	expect(run).not.toHaveBeenCalled()
	expect(network).not.toHaveBeenCalled()
	expect(await readdir(outside)).toEqual([])
})
