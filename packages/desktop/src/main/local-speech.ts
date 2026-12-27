import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { renameResilient } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	DEFAULT_LOCAL_SPEECH_SETTINGS,
	LOCAL_SPEECH_LANGUAGES,
	LOCAL_SPEECH_MODEL_BYTES,
	LOCAL_SPEECH_SAMPLE_RATE,
	type LocalSpeechEngine,
	type LocalSpeechEvent,
	type LocalSpeechInstallProgress,
	type LocalSpeechSettings,
	type LocalSpeechState,
	localSpeechEngine,
	localSpeechPreview,
	localSpeechRequestId,
	localSpeechSettings,
	localSpeechSystemVoice,
	localSpeechText,
} from '../shared/local-speech-protocol.js'
import type { LocalLibraryModel } from '../shared/model-library.js'
import {
	type LocalSpeechInstallation,
	type LocalSpeechPython,
	VOICE_DAMAGED,
	VOICE_NEEDS_PYTHON,
	VOICE_PARTIAL_FILES,
	VOICE_RUNTIME_FAILED,
	installLocalSpeech,
	localSpeechRuntimePaths,
	readLocalSpeechInstallation,
} from './local-speech-install.js'
import {
	LocalSpeechInstallShutdownError,
	LocalSpeechInstallerProcesses,
} from './local-speech-process.js'
import { speechVoice } from './local-speech-voices.js'

const voices = Object.keys(LOCAL_SPEECH_LANGUAGES).map(localSpeechEngine)
const MAX_WORKER_FRAME = 32_768
/** The chosen voice when it is not the Turkish one (`writeSettings`). */
const VOICE_FILE = 'voice.json'
const MAX_PCM_BYTES = (LOCAL_SPEECH_SAMPLE_RATE / 5) * 2
const MAX_REQUEST_AUDIO_BYTES = LOCAL_SPEECH_SAMPLE_RATE * 2 * 15 * 60

export interface LocalSpeechOptions {
	directory: string
	/** Trusted native configuration only. Never expose executable or file paths through renderer IPC. */
	python?: LocalSpeechPython
	/** Native Electron net.fetch uses the host certificate store; never supplied by a renderer. */
	fetch?: typeof fetch
	onEvent?(event: LocalSpeechEvent): void
	/** Dependency seams allow deterministic ownership, cancellation and install tests without models. */
	spawn?: typeof spawn
	readInstallation?: typeof readLocalSpeechInstallation
	install?: typeof installLocalSpeech
	/** The system's languages, most preferred first; without it the first voice stays the default. */
	systemLanguages?: () => Promise<readonly string[]>
}
interface ActiveSpeech {
	id: string
	sequence: number
	bytes: number
	pending: Set<number>
	startedAt: number
}
interface Worker {
	child: ChildProcessWithoutNullStreams
	decoder: StringDecoder
	buffer: string
	closed: Promise<void>
	resourcesTimer?: ReturnType<typeof setInterval>
}

/** One isolated optional local speech worker owned by the native application. */
export class LocalSpeechService {
	private current: LocalSpeechState = {
		settings: { ...DEFAULT_LOCAL_SPEECH_SETTINGS },
		installation: 'missing',
		worker: 'unloaded',
		device: 'cpu',
		resources: {
			modelDownloadBytes: LOCAL_SPEECH_MODEL_BYTES,
			runtimeDownloadBytes: null,
			diskBytes: null,
			ramBytes: null,
			cpuPercent: null,
			vramBytes: null,
			firstAudioMs: null,
			measuredAt: null,
		},
	}
	private readonly listeners = new Set<(event: LocalSpeechEvent) => void>()
	private readonly initialized: Promise<void>
	private settingsWrites: Promise<void> = Promise.resolve()
	private readonly installed = new Map<LocalSpeechEngine, LocalSpeechInstallation>()
	private readonly failures = new Map<LocalSpeechEngine, string>()
	private installing?: Promise<LocalSpeechState>
	private installingId?: LocalSpeechEngine
	private changing = false
	private installController?: AbortController
	private readonly installerProcesses = new LocalSpeechInstallerProcesses()
	private worker?: Worker
	private stopping: Promise<void> = Promise.resolve()
	private active?: ActiveSpeech
	private starting?: { id: string; revision: number }
	private speakRevision = 0
	private idleTimer?: ReturnType<typeof setTimeout>
	private disposed = false
	private preferencesWarning?: string
	/** A model is being downloaded: a restart would cut it off. */
	get downloadingModel(): boolean {
		return this.installing !== undefined
	}
	constructor(private readonly options: LocalSpeechOptions) {
		if (options.onEvent) this.listeners.add(options.onEvent)
		this.initialized = this.initialize()
	}
	/** A saved preferences file read over `base`; `undefined` when there is none. */
	private async storedSettings(
		name: string,
		base?: LocalSpeechSettings,
	): Promise<LocalSpeechSettings | undefined> {
		try {
			const source = await readFile(join(this.options.directory, name), 'utf8')
			if (source.length > 4_096) throw new Error('Invalid local speech preferences.')
			return localSpeechSettings(JSON.parse(source), base)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
			throw error
		}
	}
	private async readSettings(): Promise<void> {
		const main = await this.storedSettings('settings.json')
		if (main) this.current.settings = main
		else if (this.options.systemLanguages)
			Object.assign(
				this.current.settings,
				localSpeechSystemVoice(await this.options.systemLanguages()),
			)
		if (this.current.settings.engine !== 'ema-lightning') return
		const voice = await this.storedSettings(VOICE_FILE, this.current.settings).catch(
			() => undefined,
		)
		// Speech turned on in an older app, for the voice it has, stays on.
		if (voice) this.current.settings = { ...voice, enabled: voice.enabled || !!main?.enabled }
	}
	/**
	 * Desktop 0.8.105 reads only the Turkish voice in `settings.json` and refuses the whole file for
	 * another one. Another voice is therefore kept beside it, with speech off in the file it reads.
	 */
	private async writeSettings(settings: LocalSpeechSettings): Promise<void> {
		const replace = async (name: string, value: object) => {
			const temporary = join(this.options.directory, `settings-${randomUUID()}.tmp`)
			await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
			await renameResilient(temporary, join(this.options.directory, name), { cleanup: true })
		}
		const { enabled, language, engine, idleUnloadSeconds } = settings
		if (engine === 'ema-lightning') {
			await rm(join(this.options.directory, VOICE_FILE), { force: true })
			await replace('settings.json', settings)
			return
		}
		await replace(VOICE_FILE, { enabled, language, engine })
		await replace('settings.json', {
			...DEFAULT_LOCAL_SPEECH_SETTINGS,
			idleUnloadSeconds,
		})
	}
	private async initialize(): Promise<void> {
		try {
			await this.readSettings()
		} catch {
			this.preferencesWarning =
				'Saved speech preferences could not be read. Speech remains disabled.'
			this.current.error = this.preferencesWarning
		}
		await Promise.all(
			voices.map(async (id) => {
				try {
					const installed = await (this.options.readInstallation ?? readLocalSpeechInstallation)(
						this.folder(id),
						id,
					)
					if (installed) this.installed.set(id, installed)
				} catch {
					this.failures.set(
						id,
						'The voice files didn’t check out. Remove this voice and download it again.',
					)
				}
			}),
		)
	}

	// Retain the original EMA folder and receipts. A second voice never overwrites its runtime.
	private folder(id: LocalSpeechEngine): string {
		return id === 'ema-lightning' ? this.options.directory : join(this.options.directory, id)
	}
	private get installation() {
		return this.installed.get(this.current.settings.engine)
	}
	private model(id: LocalSpeechEngine): LocalLibraryModel {
		const voice = speechVoice(id)
		const language = LOCAL_SPEECH_LANGUAGES[id]
		const installed = this.installed.get(id)
		const installing = this.installingId === id
		const error = this.failures.get(id)
		return {
			id,
			name: voice.name,
			repository: voice.repository,
			description: voice.description,
			license: voice.license,
			languages: [language],
			language,
			selected: this.current.settings.engine === id,
			installation: installing ? 'installing' : installed ? 'ready' : error ? 'failed' : 'missing',
			downloadBytes: voice.downloadBytes,
			diskBytes: installed?.diskBytes ?? null,
			progress: installing ? this.current.progress : undefined,
			error,
			recommended: id === 'ema-lightning',
		}
	}
	async models(): Promise<LocalLibraryModel[]> {
		await this.initialized
		return structuredClone(voices.map((id) => this.model(id)))
	}
	subscribe(listener: (event: LocalSpeechEvent) => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
	private emit(event: LocalSpeechEvent): void {
		for (const listener of this.listeners) {
			try {
				listener(event)
			} catch {
				// A disconnected renderer cannot break worker ownership or backpressure.
			}
		}
	}
	private snapshot(): LocalSpeechState {
		const selected = this.model(this.current.settings.engine)
		const state = structuredClone(this.current)
		state.installation = selected.installation
		state.error = selected.error ?? this.current.error
		if (!selected.progress) state.progress = undefined
		state.resources.modelDownloadBytes = selected.downloadBytes
		state.resources.diskBytes = selected.diskBytes
		state.resources.runtimeDownloadBytes = this.installation?.runtimeDownloadBytes ?? null
		return state
	}
	/** Tells the page where the install is, but only when a whole percent or the step moved. */
	private noteProgress(progress: LocalSpeechInstallProgress): void {
		const before = this.current.progress
		const percent = (value: LocalSpeechInstallProgress | undefined) =>
			value?.downloadedBytes === undefined || !value.totalBytes
				? -1
				: Math.floor((100 * value.downloadedBytes) / value.totalBytes)
		this.current.progress = progress
		if (before?.step !== progress.step || percent(before) !== percent(progress)) this.changed()
	}
	private changed(): void {
		if (!this.disposed) this.emit({ type: 'state', state: this.snapshot() })
	}
	async state(): Promise<LocalSpeechState> {
		await this.initialized
		return this.snapshot()
	}
	async configure(patch: Partial<LocalSpeechSettings>): Promise<LocalSpeechState> {
		return this.save(patch, false)
	}
	private async save(
		patch: Partial<LocalSpeechSettings>,
		selecting: boolean,
	): Promise<LocalSpeechState> {
		await this.initialized
		if (this.disposed) throw new ExpectedHostAnswer('Local speech service is closed.')
		localSpeechSettings(patch, this.current.settings)
		const write = this.settingsWrites.then(async () => {
			if (this.disposed) throw new ExpectedHostAnswer('Local speech service is closed.')
			const settings = localSpeechSettings(patch, this.current.settings)
			if (!selecting && settings.engine !== this.current.settings.engine)
				throw new ExpectedHostAnswer('Choose an installed voice in Models.')
			await mkdir(this.options.directory, { recursive: true, mode: 0o700 })
			await this.writeSettings(settings)
			this.current.settings = settings
			if (this.current.error === this.preferencesWarning) this.current.error = undefined
			this.preferencesWarning = undefined
			if (!settings.enabled) {
				if (this.active) this.cancel(this.active.id)
				else this.stopWorker()
			} else this.scheduleIdleUnload()
			this.changed()
		})
		this.settingsWrites = write.catch(() => undefined)
		await write
		return this.snapshot()
	}
	private checkAvailable() {
		if (this.disposed) throw new ExpectedHostAnswer('Local speech service is closed.')
		if (this.changing) throw new ExpectedHostAnswer('Wait for the current voice change to finish.')
	}
	async select(value: string, language?: string): Promise<LocalSpeechState> {
		await this.initialized
		this.checkAvailable()
		const engine = localSpeechEngine(value)
		const supported = LOCAL_SPEECH_LANGUAGES[engine]
		if (language !== undefined && language !== supported)
			throw new ExpectedHostAnswer('Choose a language supported by this voice.')
		if (!this.installed.has(engine))
			throw new ExpectedHostAnswer('Download this voice before selecting it.')
		if (this.active || this.starting)
			throw new ExpectedHostAnswer('Stop playback before changing voices.')
		if (this.current.settings.engine === engine) return this.snapshot()
		this.changing = true
		try {
			this.stopWorker()
			await this.stopping
			this.current.resources.firstAudioMs = null
			this.current.error = this.preferencesWarning
			return await this.save({ engine, language: supported }, true)
		} finally {
			this.changing = false
		}
	}
	async install(value?: string): Promise<LocalSpeechState> {
		await this.initialized
		this.checkAvailable()
		const id = value === undefined ? this.current.settings.engine : localSpeechEngine(value)
		if (this.installed.has(id)) return this.snapshot()
		if (this.installing) {
			if (this.installingId === id) return this.installing
			throw new ExpectedHostAnswer('Finish or cancel the current voice download first.')
		}
		this.installingId = id
		this.failures.delete(id)
		const controller = new AbortController()
		this.installController = controller
		this.current.progress = { step: 'preparing' }
		this.changed()
		this.installing = (async () => {
			try {
				const installation = await (this.options.install ?? installLocalSpeech)({
					directory: this.folder(id),
					engine: id,
					python: this.options.python,
					fetch: this.options.fetch,
					run: async (...args) =>
						this.installerProcesses.run(...args).catch((error) => {
							if (error instanceof LocalSpeechInstallShutdownError || controller.signal.aborted)
								throw error
							throw new ExpectedHostAnswer(VOICE_RUNTIME_FAILED)
						}),
					signal: controller.signal,
					onProgress: (progress) => this.noteProgress(progress),
				})
				if (!this.disposed) this.installed.set(id, installation)
			} catch (error) {
				if (
					!this.disposed &&
					(!controller.signal.aborted ||
						error instanceof LocalSpeechInstallShutdownError ||
						(error instanceof Error && error.message === VOICE_PARTIAL_FILES))
				) {
					const message =
						error instanceof LocalSpeechInstallShutdownError ||
						(error instanceof Error &&
							[
								VOICE_NEEDS_PYTHON,
								VOICE_PARTIAL_FILES,
								VOICE_DAMAGED,
								VOICE_RUNTIME_FAILED,
							].includes(error.message))
							? error.message
							: 'Voice setup didn’t finish. Check your internet connection and free disk space, then try again.'
					this.failures.set(id, message)
				}
			} finally {
				this.installing = undefined
				this.installingId = undefined
				this.installController = undefined
				this.current.progress = undefined
				this.changed()
			}
			return this.snapshot()
		})()
		return this.installing
	}
	async cancelInstall(): Promise<LocalSpeechState> {
		await this.initialized
		this.installController?.abort()
		return this.installing ?? this.snapshot()
	}
	async uninstall(value?: string): Promise<LocalSpeechState> {
		await this.initialized
		this.checkAvailable()
		const id = value === undefined ? this.current.settings.engine : localSpeechEngine(value)
		if (this.installing)
			throw new ExpectedHostAnswer('Wait for the voice download to finish before removing it.')
		this.changing = true
		try {
			if (this.current.settings.engine === id) {
				this.speakRevision += 1
				this.starting = undefined
				if (this.active) this.cancel(this.active.id)
				else this.stopWorker()
				await this.stopping
				this.current.resources.firstAudioMs = null
				this.current.error = this.preferencesWarning
			}
			const directory = this.folder(id)
			const remove = (path: string) =>
				rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
			if (id === 'ema-lightning') {
				const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
					if (error.code !== 'ENOENT') throw error
					return []
				})
				for (const name of names) {
					if (
						name === 'settings.json' ||
						name === VOICE_FILE ||
						/^settings-.*\.tmp$/.test(name) ||
						name.startsWith('piper-')
					)
						continue
					await remove(join(directory, name))
				}
			} else await remove(directory)
			this.installed.delete(id)
			this.failures.delete(id)
			this.changed()
			return this.snapshot()
		} finally {
			this.changing = false
		}
	}
	async speak(input: { requestId: string; text: string; preview?: boolean }): Promise<{
		requestId: string
	}> {
		const requestId = localSpeechRequestId(input.requestId)
		const text = localSpeechText(input.text)
		const preview = input.preview === true
		this.checkAvailable()
		const revision = ++this.speakRevision
		this.starting = { id: requestId, revision }
		try {
			await this.initialized
			if (preview && text !== localSpeechPreview(this.current.settings.language))
				throw new Error(
					this.current.settings.language === 'tr'
						? 'Voice preview uses only the fixed Turkish sample.'
						: 'Use the selected voice’s fixed preview sample.',
				)
			if (this.speakRevision !== revision)
				throw new ExpectedHostAnswer('Speech request was superseded.')
			if (this.disposed) throw new ExpectedHostAnswer('Local speech service is closed.')
			if (!this.current.settings.enabled && !preview)
				throw new ExpectedHostAnswer('Enable local speech before playing audio.')
			if (!this.installation)
				throw new ExpectedHostAnswer('Download the voice first, then play this reply.')
			if (this.active) this.cancel(this.active.id)
			await this.stopping
			if (this.speakRevision !== revision)
				throw new ExpectedHostAnswer('Speech request was superseded.')
			if (this.disposed || (!this.current.settings.enabled && !preview))
				throw new ExpectedHostAnswer('Local speech is no longer enabled.')
			if (this.idleTimer) clearTimeout(this.idleTimer)
			this.idleTimer = undefined
			const worker = this.worker ?? this.startWorker()
			this.active = {
				id: requestId,
				sequence: 0,
				bytes: 0,
				pending: new Set(),
				startedAt: performance.now(),
			}
			this.starting = undefined
			this.current.worker = this.current.worker === 'ready' ? 'speaking' : 'loading'
			this.current.error = this.preferencesWarning
			this.changed()
			this.write(worker, { type: 'speak', requestId, text })
			return { requestId }
		} finally {
			if (this.starting?.revision === revision) this.starting = undefined
		}
	}
	acknowledge(requestId: string, sequence: number): void {
		localSpeechRequestId(requestId)
		if (!Number.isSafeInteger(sequence) || sequence < 0)
			throw new Error('Invalid local speech audio acknowledgement.')
		const active = this.active
		if (!active || active.id !== requestId || !active.pending.delete(sequence)) return
		if (this.worker) this.write(this.worker, { type: 'ack', requestId, sequence })
	}
	cancel(requestId: string): void {
		localSpeechRequestId(requestId)
		if (this.starting?.id === requestId) {
			this.speakRevision += 1
			this.starting = undefined
			this.emit({ type: 'end', requestId, reason: 'cancelled' })
		}
		if (!this.active || this.active.id !== requestId) return
		this.active = undefined
		this.emit({ type: 'end', requestId, reason: 'cancelled' })
		// CPU planning can block inside a tensor operation. Terminating only this owned worker
		// stops computation as well as discarding stale playback; the next request loads afresh.
		this.stopWorker()
	}
	private write(worker: Worker, message: Record<string, unknown>): void {
		if (this.worker !== worker || worker.child.stdin.destroyed) return
		worker.child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
			if (error && this.worker === worker)
				this.failWorker(worker, 'Local speech worker disconnected.')
		})
	}
	private startWorker(): Worker {
		if (!this.installation) throw new ExpectedHostAnswer('Local speech engine is not installed.')
		const paths = localSpeechRuntimePaths(
			this.folder(this.current.settings.engine),
			this.installation.runtimeDirectory,
		)
		const child = (this.options.spawn ?? spawn)(
			paths.python,
			// Isolated Python ignores PYTHON* environment options. Select UTF-8 explicitly
			// so Windows pipes preserve Turkish characters independently of the locale.
			['-I', '-X', 'utf8', '-u', paths.worker, '--models', paths.models],
			{
				cwd: paths.runtime,
				windowsHide: true,
				stdio: ['pipe', 'pipe', 'pipe'],
				env: {
					...process.env,
					HF_HUB_OFFLINE: '1',
					HF_HUB_DISABLE_TELEMETRY: '1',
					CUDA_VISIBLE_DEVICES: '',
					PYTHONNOUSERSITE: '1',
					XDG_CACHE_HOME: join(paths.runtime, 'cache'),
				},
			},
		) as ChildProcessWithoutNullStreams
		const worker: Worker = {
			child,
			buffer: '',
			decoder: new StringDecoder('utf8'),
			closed: Promise.resolve(),
		}
		worker.closed = new Promise((resolve) =>
			child.once('close', () => {
				if (worker.resourcesTimer) clearInterval(worker.resourcesTimer)
				if (this.worker === worker)
					this.failWorker(worker, 'Local speech worker stopped unexpectedly.')
				resolve()
			}),
		)
		this.worker = worker
		child.stdout.on('data', (chunk: Buffer) => {
			if (this.worker !== worker) return
			worker.buffer += worker.decoder.write(chunk)
			while (worker.buffer.includes('\n')) {
				const boundary = worker.buffer.indexOf('\n')
				if (boundary > MAX_WORKER_FRAME) {
					this.failWorker(worker, 'Voice couldn’t play this reply. Try again.')
					return
				}
				const frame = worker.buffer.slice(0, boundary)
				worker.buffer = worker.buffer.slice(boundary + 1)
				try {
					this.readWorkerFrame(worker, JSON.parse(frame))
				} catch {
					this.failWorker(worker, 'Voice couldn’t play this reply. Try again.')
					return
				}
				if (this.worker !== worker) return
			}
			if (worker.buffer.length > MAX_WORKER_FRAME)
				this.failWorker(worker, 'Voice couldn’t play this reply. Try again.')
		})
		child.stderr.resume()
		child.once('error', () =>
			this.failWorker(worker, 'Voice couldn’t start. Restart Namzu, then try again.'),
		)
		worker.resourcesTimer = setInterval(() => {
			if (this.worker === worker) this.write(worker, { type: 'sample' })
		}, 2_000)
		worker.resourcesTimer.unref()
		return worker
	}
	private updateResources(value: unknown): void {
		if (!value || typeof value !== 'object') return
		const resources = value as Record<string, unknown>
		for (const field of ['ramBytes', 'cpuPercent'] as const) {
			const sample = resources[field]
			if (sample === null || (typeof sample === 'number' && Number.isFinite(sample) && sample >= 0))
				this.current.resources[field] = sample
		}
		this.current.resources.measuredAt = new Date().toISOString()
	}
	private readWorkerFrame(worker: Worker, value: unknown): void {
		if (!value || typeof value !== 'object' || Array.isArray(value))
			throw new Error('Invalid speech frame.')
		const frame = value as Record<string, unknown>
		if (['started', 'resources', 'ready'].includes(frame.type as string)) {
			this.updateResources(frame.resources)
			if (frame.type === 'ready') this.current.worker = this.active ? 'speaking' : 'ready'
			this.changed()
			return
		}
		if (frame.type === 'loading') {
			this.current.worker = 'loading'
			this.changed()
			return
		}
		const active = this.active
		if (!active || frame.requestId !== active.id) return
		if (frame.type === 'audio') {
			if (
				frame.sequence !== active.sequence ||
				frame.sampleRate !== LOCAL_SPEECH_SAMPLE_RATE ||
				typeof frame.pcmBase64 !== 'string' ||
				!/^[A-Za-z0-9+/]+={0,2}$/.test(frame.pcmBase64) ||
				frame.pcmBase64.length > Math.ceil(MAX_PCM_BYTES / 3) * 4 ||
				active.pending.size >= 2
			)
				throw new Error('Invalid speech audio.')
			const pcm = Buffer.from(frame.pcmBase64, 'base64')
			if (
				!pcm.length ||
				pcm.length > MAX_PCM_BYTES ||
				pcm.length % 2 !== 0 ||
				pcm.toString('base64') !== frame.pcmBase64
			)
				throw new Error('Invalid speech audio.')
			active.bytes += pcm.length
			if (active.bytes > MAX_REQUEST_AUDIO_BYTES)
				throw new Error('Speech audio exceeded its limit.')
			active.pending.add(active.sequence)
			active.sequence += 1
			if (frame.sequence === 0) {
				// Includes model cold loading and IPC overhead observed on this device.
				this.current.resources.firstAudioMs = performance.now() - active.startedAt
				this.current.resources.measuredAt = new Date().toISOString()
				this.current.worker = 'speaking'
				this.changed()
			}
			this.emit({
				type: 'audio',
				requestId: active.id,
				sequence: frame.sequence as number,
				sampleRate: LOCAL_SPEECH_SAMPLE_RATE,
				format: 'pcm_s16le',
				channels: 1,
				pcmBase64: frame.pcmBase64,
			})
			return
		}
		if (frame.type === 'end') {
			if (active.pending.size !== 0)
				throw new Error('The voice stopped before the reply finished playing. Try again.')
			this.active = undefined
			this.current.worker = 'ready'
			this.updateResources(frame.resources)
			this.emit({ type: 'end', requestId: active.id, reason: 'completed' })
			this.changed()
			this.scheduleIdleUnload()
			return
		}
		if (frame.type === 'error') {
			this.failWorker(worker, 'Local speech generation failed. Try a shorter sentence.')
			return
		}
		throw new Error('Invalid speech event.')
	}
	private failWorker(worker: Worker, message: string): void {
		if (this.worker !== worker) return
		const requestId = this.active?.id
		this.active = undefined
		this.current.error = message
		if (requestId) this.emit({ type: 'error', requestId, message })
		this.stopWorker()
	}
	private stopWorker(): void {
		if (this.idleTimer) clearTimeout(this.idleTimer)
		this.idleTimer = undefined
		const worker = this.worker
		this.worker = undefined
		if (worker) {
			if (worker.resourcesTimer) clearInterval(worker.resourcesTimer)
			worker.child.stdin.destroy()
			if (worker.child.exitCode === null && worker.child.signalCode === null)
				worker.child.kill('SIGTERM')
			this.stopping = worker.closed
		}
		this.current.worker = 'unloaded'
		this.current.resources.ramBytes = null
		this.current.resources.cpuPercent = null
		this.current.resources.measuredAt = null
		this.changed()
	}
	private scheduleIdleUnload(): void {
		if (this.idleTimer) clearTimeout(this.idleTimer)
		this.idleTimer = undefined
		if (
			this.disposed ||
			!this.worker ||
			this.active ||
			this.current.settings.idleUnloadSeconds === 0
		)
			return
		this.idleTimer = setTimeout(
			() => this.stopWorker(),
			this.current.settings.idleUnloadSeconds * 1_000,
		)
		this.idleTimer.unref()
	}
	async dispose(): Promise<void> {
		if (this.disposed) return this.installerProcesses.close()
		this.disposed = true
		this.speakRevision += 1
		this.starting = undefined
		this.installController?.abort()
		if (this.active) this.cancel(this.active.id)
		else this.stopWorker()
		await Promise.all([
			this.stopping,
			this.settingsWrites,
			this.installing,
			this.installerProcesses.close(),
		])
		this.listeners.clear()
	}
}

/** Structural @namzu/live SpeechSynthesizer adapter without introducing a Desktop dependency. */
export class LocalSpeechSynthesizer {
	constructor(private readonly service: LocalSpeechService) {}
	async *synthesize(
		text: AsyncIterable<string>,
		context: { signal: AbortSignal; turnId: string },
	): AsyncIterable<{
		final: boolean
		frame: {
			channels: number
			data: Uint8Array
			format: 'pcm_s16le'
			sampleRateHz: number
			samplesPerChannel: number
			sequence: number
		}
	}> {
		let segment = ''
		let outputSequence = 0
		const speak = async function* (service: LocalSpeechService, body: string) {
			const requestId = `synthesis_${randomUUID()}`
			const inbox: LocalSpeechEvent[] = []
			let wake: (() => void) | undefined
			let finished = false
			const unsubscribe = service.subscribe((event) => {
				if (event.type === 'state' || event.requestId !== requestId) return
				inbox.push(event)
				wake?.()
			})
			const abort = () => service.cancel(requestId)
			context.signal.addEventListener('abort', abort, { once: true })
			try {
				if (context.signal.aborted) return
				await service.speak({ requestId, text: body })
				while (!finished && !context.signal.aborted) {
					if (!inbox.length)
						await new Promise<void>((resolve) => {
							wake = resolve
						})
					wake = undefined
					while (inbox.length) {
						const event = inbox.shift()
						if (!event || event.type === 'state') continue
						if (event.type === 'audio') {
							const data = Buffer.from(event.pcmBase64, 'base64')
							yield {
								final: false,
								frame: {
									channels: 1,
									data,
									format: 'pcm_s16le' as const,
									sampleRateHz: event.sampleRate,
									samplesPerChannel: data.length / 2,
									sequence: outputSequence++,
								},
							}
							service.acknowledge(requestId, event.sequence)
						} else if (event.type === 'error') throw new Error(event.message)
						else finished = true
					}
				}
			} finally {
				context.signal.removeEventListener('abort', abort)
				unsubscribe()
				if (!finished) service.cancel(requestId)
			}
		}
		for await (const delta of text) {
			if (context.signal.aborted) return
			if (typeof delta !== 'string' || delta.length > 8_000)
				throw new Error('Invalid or oversized speech text stream segment.')
			segment += delta
			while (segment.length >= 500 || /[.!?\n]\s*$/.test(segment)) {
				const boundary = Math.min(segment.length, 500)
				const body = segment.slice(0, boundary)
				segment = segment.slice(boundary)
				if (body.trim()) yield* speak(this.service, body)
			}
		}
		if (segment.trim() && !context.signal.aborted) yield* speak(this.service, segment)
		if (!context.signal.aborted)
			yield {
				final: true,
				frame: {
					channels: 1,
					data: new Uint8Array(),
					format: 'pcm_s16le',
					sampleRateHz: LOCAL_SPEECH_SAMPLE_RATE,
					samplesPerChannel: 0,
					sequence: outputSequence,
				},
			}
	}
}
