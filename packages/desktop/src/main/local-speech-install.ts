import { createHash, randomUUID } from 'node:crypto'
import {
	copyFile,
	lstat,
	mkdir,
	open,
	readFile,
	readdir,
	realpath,
	rmdir,
	stat,
	unlink,
	writeFile,
} from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { renameResilient } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type {
	LocalSpeechEngine,
	LocalSpeechInstallProgress,
} from '../shared/local-speech-protocol.js'
import {
	EMA_WHEEL_SHA256,
	EMA_WHEEL_URL,
	LOCAL_SPEECH_WORKER_SOURCE,
} from './local-speech-assets.js'
import {
	LocalSpeechInstallShutdownError,
	LocalSpeechInstallerProcesses,
} from './local-speech-process.js'
import { type VoiceFile, piperWheel, speechVoice } from './local-speech-voices.js'

export interface LocalSpeechPython {
	program: string
	args?: string[]
}
export interface LocalSpeechInstallation {
	v: 1
	modelRevision: string
	sourceRevision: string
	engineVersion: '1.0.1' | '1.4.2'
	runtimeDirectory: string
	workerSha256: string
	runtimeDownloadBytes: number
	diskBytes: number
	installedAt: string
}
export interface LocalSpeechInstallOptions {
	engine?: LocalSpeechEngine
	directory: string
	python?: LocalSpeechPython
	signal?: AbortSignal
	/** Test seam, never accepted from a renderer. */
	run?: typeof runLocalSpeechCommand
	fetch?: typeof fetch
	/** Told where the install is, so the settings page can show it moving. */
	onProgress?: (progress: LocalSpeechInstallProgress) => void
}

/**
 * The three sentences the install flow's own catch sites compare an error against. They are
 * constants so the throw and the comparison cannot drift apart, and no comparison reads loose text.
 */
export const VOICE_NEEDS_PYTHON =
	'Voice setup needs Python 3.11 to 3.14. Install it, then try again.'
export const VOICE_PARTIAL_FILES =
	'Voice setup didn’t finish, and the partial files couldn’t be removed. Restart Namzu, then try again.'
export const VOICE_RUNTIME_FAILED =
	'Couldn’t prepare the voice runtime. Check Python 3.11 to 3.14, available disk space and access to the package servers, then try again.'
export const VOICE_DAMAGED = 'The downloaded voice is damaged. Download it again.'

export const LOCAL_SPEECH_WORKER_SHA256 = createHash('sha256')
	.update(LOCAL_SPEECH_WORKER_SOURCE)
	.digest('hex')

export function localSpeechRuntimePaths(directory: string, runtimeDirectory: string) {
	if (!/^runtime-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runtimeDirectory))
		throw new Error('The saved voice is incomplete. Download it again.')
	const runtime = join(directory, runtimeDirectory)
	return {
		runtime,
		python: join(
			runtime,
			'venv',
			process.platform === 'win32' ? 'Scripts' : 'bin',
			`python${process.platform === 'win32' ? '.exe' : ''}`,
		),
		worker: join(runtime, 'worker.py'),
		models: join(runtime, 'models'),
	}
}

/** Subprocess arguments are fixed by the installer; shell interpolation is never involved. */
const standaloneInstallerProcesses = new LocalSpeechInstallerProcesses()
export function runLocalSpeechCommand(
	program: string,
	args: string[],
	options: { cwd: string; signal?: AbortSignal },
): Promise<string> {
	return standaloneInstallerProcesses.run(program, args, options)
}

async function sha256File(path: string): Promise<string> {
	const file = await open(path, 'r')
	const hash = createHash('sha256')
	try {
		for await (const data of file.createReadStream({ autoClose: false })) hash.update(data)
	} finally {
		await file.close()
	}
	return hash.digest('hex')
}

async function verifyRegularFile(path: string, bytes?: number, sha256?: string): Promise<void> {
	const metadata = await lstat(path)
	if (
		!metadata.isFile() ||
		metadata.isSymbolicLink() ||
		(bytes !== undefined && metadata.size !== bytes)
	)
		throw new Error(VOICE_DAMAGED)
	if (sha256 !== undefined && (await sha256File(path)) !== sha256) throw new Error(VOICE_DAMAGED)
}

/** No subprocess, model loading or network access when reading the installed state. */
export async function readLocalSpeechInstallation(
	directory: string,
	engine: LocalSpeechEngine = 'ema-lightning',
): Promise<LocalSpeechInstallation | undefined> {
	const voice = speechVoice(engine)
	let record: unknown
	try {
		if (engine !== 'ema-lightning' && !(await lstat(directory)).isDirectory())
			throw new Error(VOICE_DAMAGED)
		const raw = await readFile(join(directory, 'installation.json'), 'utf8')
		if (raw.length > 8_192) throw new Error('The saved voice is incomplete. Download it again.')
		record = JSON.parse(raw)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
		throw error
	}
	if (!record || typeof record !== 'object')
		throw new Error('The saved voice is incomplete. Download it again.')
	const value = record as LocalSpeechInstallation
	if (
		value.v !== 1 ||
		value.modelRevision !== voice.modelRevision ||
		value.sourceRevision !== voice.sourceRevision ||
		value.engineVersion !== voice.engineVersion ||
		value.workerSha256 !== voice.workerSha256 ||
		!Number.isSafeInteger(value.runtimeDownloadBytes) ||
		value.runtimeDownloadBytes < 0 ||
		!Number.isSafeInteger(value.diskBytes) ||
		value.diskBytes < 0 ||
		typeof value.installedAt !== 'string'
	)
		throw new Error('The saved voice is incomplete. Download it again.')
	const paths = localSpeechRuntimePaths(directory, value.runtimeDirectory)
	await verifyRegularFile(paths.python)
	await verifyRegularFile(paths.worker, undefined, voice.workerSha256)
	// Model hashing is repeated by the worker before restricted tensor loading; state only checks sizes.
	for (const model of voice.files)
		await verifyRegularFile(join(paths.models, model.name), model.bytes)
	return value
}

async function treeBytes(root: string): Promise<number> {
	let bytes = 0
	let count = 0
	const walk = async (directory: string): Promise<void> => {
		for (const name of await readdir(directory)) {
			if (++count > 100_000) throw new Error('The saved voice is incomplete. Download it again.')
			const path = join(directory, name)
			const stat = await lstat(path)
			if (stat.isSymbolicLink()) continue
			if (stat.isDirectory()) await walk(path)
			else if (stat.isFile()) bytes += stat.size
		}
	}
	await walk(root)
	return bytes
}

async function downloadModel(
	model: VoiceFile,
	path: string,
	options: LocalSpeechInstallOptions,
	before = 0,
	total = 0,
): Promise<void> {
	let response: Response
	try {
		response = await (options.fetch ?? fetch)(model.url, { signal: options.signal })
	} catch {
		throw new Error('The voice couldn’t be downloaded. Check the connection and try again.')
	}
	if (!response.ok || !response.body)
		throw new Error('The voice couldn’t be downloaded. Check the connection and try again.')
	const file = await open(path, 'wx', 0o600)
	const hash = createHash('sha256')
	let bytes = 0
	const reader = response.body.getReader()
	try {
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			bytes += value.byteLength
			options.onProgress?.({
				step: 'downloading',
				downloadedBytes: before + bytes,
				totalBytes: total,
			})
			if (bytes > model.bytes) throw new Error(VOICE_DAMAGED)
			hash.update(value)
			await file.writeFile(value)
		}
		if (bytes !== model.bytes || hash.digest('hex') !== model.sha256) throw new Error(VOICE_DAMAGED)
	} catch (error) {
		if (error instanceof Error && error.message === VOICE_DAMAGED) throw error
		throw new Error('The voice couldn’t be downloaded. Check the connection and try again.')
	} finally {
		await reader.cancel().catch(() => undefined)
		reader.releaseLock()
		await file.close()
	}
}

/** Only the runtime mkdir-created by this invocation, with its exact private ownership token. */
async function rollbackRuntime(
	directory: string,
	runtimeDirectory: string,
	token: string,
): Promise<void> {
	const { runtime } = localSpeechRuntimePaths(directory, runtimeDirectory)
	const metadata = await lstat(runtime)
	const canonicalRuntime = await realpath(runtime)
	if (
		!metadata.isDirectory() ||
		metadata.isSymbolicLink() ||
		relative(await realpath(directory), canonicalRuntime) !== runtimeDirectory
	)
		throw new Error('Namzu couldn’t safely remove the downloaded voice, so it left it in place.')
	const marker = join(runtime, '.install-owner')
	const markerStat = await lstat(marker)
	if (
		!markerStat.isFile() ||
		markerStat.isSymbolicLink() ||
		markerStat.size !== token.length ||
		(await readFile(marker, 'utf8')) !== token
	)
		throw new Error('Namzu couldn’t safely remove the downloaded voice, so it left it in place.')
	let count = 0
	const entries: { path: string; directory: boolean }[] = []
	const inspect = async (path: string, depth: number): Promise<void> => {
		if (depth > 32)
			throw new Error('Namzu couldn’t safely remove the downloaded voice, so it left it in place.')
		if (path !== runtime && !localSpeechContainsPath(canonicalRuntime, await realpath(path)))
			throw new Error('Namzu couldn’t safely remove the downloaded voice, so it left it in place.')
		for (const name of await readdir(path)) {
			const child = join(path, name)
			if (child === marker) continue
			if (++count > 100_000)
				throw new Error(
					'Namzu couldn’t safely remove the downloaded voice, so it left it in place.',
				)
			const stat = await lstat(child)
			if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()))
				throw new Error(
					'Namzu couldn’t safely remove the downloaded voice, so it left it in place.',
				)
			if (stat.isDirectory()) await inspect(child, depth + 1)
			entries.push({ path: child, directory: stat.isDirectory() })
		}
	}
	await inspect(runtime, 0)
	for (const entry of entries) {
		const stat = await lstat(entry.path)
		if (
			stat.isSymbolicLink() ||
			stat.isDirectory() !== entry.directory ||
			!localSpeechContainsPath(canonicalRuntime, await realpath(entry.path))
		)
			throw new Error('Namzu couldn’t safely remove the downloaded voice, so it left it in place.')
		if (entry.directory) await rmdir(entry.path)
		else await unlink(entry.path)
	}
	await unlink(marker)
	await rmdir(runtime)
}

/**
 * The CPython that ships inside the installed app, under `<resources>/runtime/python/python` (or the older `<resources>/python`). It is a
 * python-build-standalone build with venv and pip, so speech needs nothing from the machine.
 * Only a regular file counts: a missing, linked or foreign entry falls through to the lookup.
 */
export async function bundledLocalSpeechPython(
	resourcesPath: string | undefined = (process as { resourcesPath?: string }).resourcesPath,
	platform: NodeJS.Platform = process.platform,
): Promise<LocalSpeechPython | undefined> {
	if (!resourcesPath) return undefined
	// The document runtime comes first (one Python for documents and speech); the older
	// `<resources>/python` stays as the fallback for an install updated in place.
	for (const base of [
		join(resourcesPath, 'runtime', 'python', 'python'),
		join(resourcesPath, 'python'),
	]) {
		const interpreter =
			platform === 'win32' ? join(base, 'python.exe') : join(base, 'bin', 'python3')
		try {
			if ((await lstat(interpreter)).isFile()) return { program: interpreter, args: [] }
		} catch {
			/* Not here; the next place, then the existing lookup, follows. */
		}
	}
	return undefined
}

async function defaultPython(): Promise<LocalSpeechPython> {
	const bundled = await bundledLocalSpeechPython()
	if (bundled) return bundled
	if (process.platform === 'darwin') {
		// Finder does not inherit the shell’s PATH. Unversioned Homebrew Python may also be
		// newer than the signed wheels. Prefer a supported version before trying PATH.
		const prefixes =
			process.arch === 'arm64'
				? ['/opt/homebrew/bin', '/usr/local/bin']
				: ['/usr/local/bin', '/opt/homebrew/bin']
		for (const minor of [12, 13, 14, 11]) {
			for (const prefix of prefixes) {
				const program = join(prefix, `python3.${minor}`)
				if (
					await stat(program).then(
						(s) => s.isFile(),
						() => false,
					)
				)
					return { program, args: [] }
			}
		}
	}
	if (process.platform !== 'win32') return { program: 'python3', args: [] }
	const nativeData = process.env.LOCALAPPDATA
	if (nativeData) {
		const installed = join(nativeData, 'Python', 'bin', 'python.exe')
		try {
			if ((await lstat(installed)).isFile()) return { program: installed, args: [] }
		} catch {
			/* PATH fallback below. */
		}
	}
	return { program: 'python.exe', args: [] }
}

/** The pinned Visual C++ runtime wheel torch needs on Windows; nothing elsewhere. */
export function windowsRuntimeRequirements(platform: NodeJS.Platform): string[] {
	return platform === 'win32' ? ['msvc-runtime==14.44.35112'] : []
}

const VC_RUNTIME_DLL = /^(?:msvcp|vcruntime|vcomp|concrt|vcamp|vccorlib)\d[\w]*\.dll$/i

/**
 * Copies the Visual C++ runtime DLLs that `msvc-runtime` left in the venv's Scripts folder into
 * torch's own `lib` folder. The venv's python.exe is a launcher for the bundled interpreter, so
 * the Scripts folder is not on its DLL search path, while torch loads `c10.dll` with the search
 * set to its own folder. Verified on a clean Windows image: the wheel alone leaves `import torch`
 * failing with WinError 126, and this copy makes it load. A no-op where there is nothing to copy.
 */
export async function copyVisualCRuntimeIntoTorch(venv: string): Promise<number> {
	return copyRuntimeDlls(venv, 'torch', 'lib')
}
async function copyRuntimeDlls(venv: string, ...parts: string[]): Promise<number> {
	const scripts = join(venv, 'Scripts')
	const target = join(venv, 'Lib', 'site-packages', ...parts)
	let names: string[]
	try {
		names = (await readdir(scripts)).filter((name) => VC_RUNTIME_DLL.test(name))
		if (!(await lstat(target)).isDirectory()) return 0
	} catch {
		return 0
	}
	let copied = 0
	for (const name of names) {
		if (!(await lstat(join(scripts, name))).isFile()) continue
		await copyFile(join(scripts, name), join(target, name))
		copied += 1
	}
	return copied
}

/** Explicit user action only. Nothing here runs at app startup or when merely enabling speech. */
export async function installLocalSpeech(
	options: LocalSpeechInstallOptions,
): Promise<LocalSpeechInstallation> {
	const directory = resolve(options.directory)
	await mkdir(directory, { recursive: true, mode: 0o700 })
	const engine = options.engine ?? 'ema-lightning'
	const voice = speechVoice(engine)
	const existing = await readLocalSpeechInstallation(directory, engine)
	if (existing) return existing
	options.onProgress?.({ step: 'preparing' })
	const python = options.python ?? (await defaultPython())
	const run = options.run ?? runLocalSpeechCommand
	const metadata = JSON.parse(
		await run(
			python.program,
			[
				...(python.args ?? []),
				'-I',
				'-c',
				'import json,sys; print(json.dumps({"major":sys.version_info.major,"minor":sys.version_info.minor}))',
			],
			{ cwd: directory, signal: options.signal },
		).catch((error) => {
			if (error instanceof LocalSpeechInstallShutdownError || options.signal?.aborted) throw error
			throw new ExpectedHostAnswer(VOICE_NEEDS_PYTHON)
		}),
	) as { major?: number; minor?: number }
	if (metadata.major !== 3 || !metadata.minor || metadata.minor < 11 || metadata.minor > 14)
		throw new ExpectedHostAnswer(VOICE_NEEDS_PYTHON)
	const runtimeDirectory = `runtime-${randomUUID()}`
	const paths = localSpeechRuntimePaths(directory, runtimeDirectory)
	const wheels = join(paths.runtime, 'wheels')
	await mkdir(paths.runtime, { mode: 0o700 })
	const ownershipToken = randomUUID()
	await writeFile(join(paths.runtime, '.install-owner'), ownershipToken, {
		flag: 'wx',
		mode: 0o600,
	})
	try {
		await mkdir(paths.models, { mode: 0o700 })
		await mkdir(wheels, { mode: 0o700 })
		await writeFile(paths.worker, voice.worker, { flag: 'wx', mode: 0o600 })
		await run(
			python.program,
			[...(python.args ?? []), '-I', '-m', 'venv', '--copies', join(paths.runtime, 'venv')],
			{ cwd: directory, signal: options.signal },
		)
		const piper =
			engine === 'ema-lightning' ? undefined : piperWheel(process.platform, process.arch)
		const cpuWheel = process.platform !== 'darwin'
		const torch = cpuWheel ? 'torch==2.14.1+cpu' : 'torch==2.14.1'
		const numpy = metadata.minor === 11 ? 'numpy==2.3.5' : 'numpy==2.5.3'
		const runtimeDlls = windowsRuntimeRequirements(process.platform)
		const pip = ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check']
		const runOptions = { cwd: directory, signal: options.signal }
		if (!piper)
			await run(
				paths.python,
				[
					...pip,
					'download',
					'--only-binary=:all:',
					'--dest',
					wheels,
					'--index-url',
					cpuWheel ? 'https://download.pytorch.org/whl/cpu' : 'https://pypi.org/simple',
					torch,
				],
				runOptions,
			)
		const dependencies = piper
			? [
					metadata.minor === 14 ? 'onnxruntime==1.24.3' : 'onnxruntime==1.23.2',
					'pathvalidate==3.3.1',
				]
			: ['huggingface-hub==2.1.1', 'normalizer-tr==0.4.0']
		const required = [numpy, ...dependencies, ...runtimeDlls]
		const constraints = join(paths.runtime, 'constraints.txt')
		await writeFile(constraints, `${[...(piper ? [] : [torch]), ...required].join('\n')}\n`, {
			mode: 0o600,
		})
		const wheel = piper ?? { url: EMA_WHEEL_URL, sha256: EMA_WHEEL_SHA256 }
		await run(
			paths.python,
			[
				...pip,
				'download',
				'--only-binary=:all:',
				'--dest',
				wheels,
				'--find-links',
				wheels,
				'--constraint',
				constraints,
				'--index-url',
				'https://pypi.org/simple',
				`${wheel.url}#sha256=${wheel.sha256}`,
				...required,
			],
			runOptions,
		)
		await verifyRegularFile(
			join(wheels, new URL(wheel.url).pathname.split('/').at(-1) ?? ''),
			undefined,
			wheel.sha256,
		)
		const runtimeDownloadBytes = await treeBytes(wheels)
		await run(
			paths.python,
			[
				...pip,
				'install',
				'--no-index',
				'--find-links',
				wheels,
				'--only-binary=:all:',
				'--constraint',
				constraints,
				...(piper ? ['piper-tts==1.4.2'] : ['ema-lightning==1.0.1', torch]),
				...required,
			],
			runOptions,
		)
		if (runtimeDlls.length > 0) {
			const venv = join(paths.runtime, 'venv')
			if (piper) {
				await copyRuntimeDlls(venv, 'onnxruntime', 'capi')
				await copyRuntimeDlls(venv, 'piper')
			} else await copyVisualCRuntimeIntoTorch(venv)
		}
		const total = voice.downloadBytes
		let before = 0
		for (const model of voice.files) {
			await downloadModel(model, join(paths.models, model.name), options, before, total)
			before += model.bytes
		}
		options.onProgress?.({ step: 'checking' })
		await run(
			paths.python,
			[
				'-I',
				'-c',
				piper
					? 'import importlib.metadata as m; assert m.version("piper-tts") == "1.4.2"; import numpy,onnxruntime; from piper import PiperVoice'
					: 'import importlib.metadata as m; assert m.version("ema-lightning") == "1.0.1"; import numpy,torch; assert torch.__version__.startswith("2.14.1")',
			],
			{ cwd: directory, signal: options.signal },
		)
		const installation: LocalSpeechInstallation = {
			v: 1,
			modelRevision: voice.modelRevision,
			sourceRevision: voice.sourceRevision,
			engineVersion: voice.engineVersion,
			runtimeDirectory,
			workerSha256: voice.workerSha256,
			runtimeDownloadBytes,
			diskBytes: await treeBytes(paths.runtime),
			installedAt: new Date().toISOString(),
		}
		options.signal?.throwIfAborted()
		const temporary = join(directory, `installation-${randomUUID()}.tmp`)
		await writeFile(temporary, JSON.stringify(installation), { flag: 'wx', mode: 0o600 })
		await renameResilient(temporary, join(directory, 'installation.json'), { cleanup: true })
		return installation
	} catch (error) {
		if (error instanceof LocalSpeechInstallShutdownError) throw error
		try {
			await rollbackRuntime(directory, runtimeDirectory, ownershipToken)
		} catch {
			throw new Error(VOICE_PARTIAL_FILES)
		}
		throw error
	}
}

/** Used by native setup receipts; always confines a path to the selected private speech directory. */
export function localSpeechContainsPath(directory: string, path: string): boolean {
	const inside = relative(resolve(directory), resolve(path))
	return inside !== '' && !inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside)
}
