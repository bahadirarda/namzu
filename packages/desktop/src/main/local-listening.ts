import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	LOCAL_LISTENING_SAMPLE_RATE,
	type LocalListeningEvent,
	type LocalListeningInstallProgress,
	type LocalListeningState,
} from '../shared/local-listening-protocol.js'
import type { LocalLibraryModel } from '../shared/model-library.js'
import { plainErrorText } from '../shared/plain-error.js'
import {
	DEFAULT_LISTENING_MODEL,
	LISTENING_LANGUAGE,
	LISTENING_MODELS,
	type ListeningModel,
} from './local-listening-assets.js'
import {
	type ListeningEngine,
	type ListeningVadStream,
	WorkerListeningEngine,
	unpackedWorkerPath,
} from './local-listening-engine.js'
import {
	LocalListeningInstallCancelled,
	type LocalListeningInstallation,
	type LocalListeningModelPaths,
	installLocalListening,
	localListeningModelPaths,
	readLocalListeningInstallation,
	uninstallLocalListening,
} from './local-listening-install.js'
import {
	computerListeningLanguage,
	readListeningSelection,
	saveListeningSelection,
} from './local-listening-selection.js'
import {
	AsyncChannel,
	FEED_SAMPLES,
	type ListeningFrame,
	SampleRing,
	type TimelineEvent,
	VadTimeline,
	listeningFrameSamples,
	utteranceSamples,
} from './local-listening-stream.js'

export const DEFAULT_LISTENING_IDLE_UNLOAD_MS = 300_000

export interface LocalListeningOptions {
	/** The `local-listening` folder under the profile (trusted native configuration only). */
	directory: string
	/** Native Electron net.fetch uses the host certificate store; never supplied by a renderer. */
	fetch?: typeof fetch
	/**
	 * The computer's languages, most preferred first. A profile with no saved choice and nothing
	 * downloaded starts in the first; without this it starts in Turkish.
	 */
	systemLanguages?: () => Promise<readonly string[]>
	onEvent?(event: LocalListeningEvent): void
	/** Zero keeps a loaded model in memory. */
	idleUnloadMs?: number
	/** Dependency seams allow deterministic install, ownership and unload tests without models. */
	createEngine?(paths: LocalListeningModelPaths, language: string): ListeningEngine
	install?: typeof installLocalListening
	readInstallation?: typeof readLocalListeningInstallation
	uninstall?: typeof uninstallLocalListening
}

/** Where the compiled worker lives, with the unpacked copy chosen inside a packaged app. */
export function defaultListeningWorkerUrl(): URL {
	const path = fileURLToPath(new URL('./local-listening-worker.mjs', import.meta.url))
	return pathToFileURL(unpackedWorkerPath(path))
}

const NOT_INSTALLED = 'Listening isn’t downloaded yet. Download it in Settings first.'

interface Entry {
	model: ListeningModel
	directory: string
	state: LocalListeningState
}

const CHANGING = 'Wait for the current voice input change to finish.'
const IN_USE = 'Stop voice input or recording before changing the listening model.'

/** Keeps downloaded models independent while sharing a single active pair of inference workers. */
export class LocalListeningService {
	private readonly entries: Entry[]
	private modelId: string = DEFAULT_LISTENING_MODEL
	private languageCode: string = LISTENING_LANGUAGE
	/** The language was taken from the computer and is not saved yet. */
	private unsaved = false
	private changing?: 'active' | 'other'
	private readonly listeners = new Set<(event: LocalListeningEvent) => void>()
	private readonly initialized: Promise<void>
	private installing?: { entry: Entry; promise: Promise<LocalListeningState> }
	private installController?: AbortController
	private engine?: ListeningEngine
	private openStreams = 0
	private working = 0
	private engineTimer?: ReturnType<typeof setTimeout>
	private recognizerTimer?: ReturnType<typeof setTimeout>
	private recognizerLoaded = false
	private warming?: symbol
	private disposed = false
	/** A model is being downloaded: a restart would cut it off. */
	get downloadingModel(): boolean {
		return this.installing !== undefined
	}
	constructor(private readonly options: LocalListeningOptions) {
		this.entries = LISTENING_MODELS.map((model) => ({
			model,
			// Never move or overwrite an existing Turbo installation.
			directory:
				model.id === DEFAULT_LISTENING_MODEL
					? options.directory
					: join(options.directory, 'library', model.id),
			state: {
				installation: 'missing',
				engine: 'unloaded',
				device: 'cpu',
				downloadBytes: model.assets.reduce((total, file) => total + file.bytes, 0),
				diskBytes: null,
			},
		}))
		if (options.onEvent) this.listeners.add(options.onEvent)
		this.initialized = this.initialize()
	}
	private entry(id = this.modelId): Entry {
		const entry = this.entries.find(({ model }) => model.id === id)
		if (!entry) throw new ExpectedHostAnswer('Choose a voice input model from the library.')
		return entry
	}

	private async initialize(): Promise<void> {
		const read = this.options.readInstallation ?? readLocalListeningInstallation
		const saved = await readListeningSelection(this.options.directory)
		if (saved) {
			this.modelId = saved.modelId
			this.languageCode = saved.language
		}
		await Promise.all(
			this.entries.map(async (entry) => {
				try {
					const installation = await read(entry.directory, entry.model.assets, entry.model.revision)
					if (installation) this.applyInstallation(entry, installation)
				} catch (error) {
					entry.state.installation = 'failed'
					entry.state.error = error instanceof Error ? error.message : 'Listening is unavailable.'
				}
			}),
		)
		// Only a profile with nothing saved and nothing downloaded: a setup that works is left as it is.
		if (saved || !this.options.systemLanguages) return
		if (this.entries.some(({ state }) => state.installation !== 'missing')) return
		const tags = await this.options.systemLanguages().catch(() => [])
		this.languageCode = computerListeningLanguage(tags, this.entry().model.languages)
		this.unsaved = true
	}
	subscribe(listener: (event: LocalListeningEvent) => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
	private emit(): void {
		if (this.disposed) return
		const event: LocalListeningEvent = { type: 'state', state: this.snapshot() }
		for (const listener of this.listeners) {
			try {
				listener(event)
			} catch {
				// A disconnected renderer cannot break ownership of the workers.
			}
		}
	}
	get language(): string {
		return this.languageCode
	}

	private languageFor(model: ListeningModel): string {
		return model.languages.includes(this.languageCode) ? this.languageCode : LISTENING_LANGUAGE
	}
	private snapshot(entry = this.entry()): LocalListeningState {
		return structuredClone({
			...entry.state,
			modelId: entry.model.id,
			language: this.languageFor(entry.model),
			engine:
				entry.model.id !== this.modelId || !this.engine
					? 'unloaded'
					: this.working > 0
						? 'working'
						: 'ready',
		})
	}
	async state(): Promise<LocalListeningState> {
		await this.initialized
		return this.snapshot()
	}
	async models(): Promise<LocalLibraryModel[]> {
		await this.initialized
		return structuredClone(
			this.entries.map(({ model, state }) => ({
				id: model.id,
				name: model.name,
				description: model.description,
				repository: model.repository,
				license: model.license,
				languages: model.languages,
				language: this.languageFor(model),
				selected: model.id === this.modelId,
				recommended: model.id === DEFAULT_LISTENING_MODEL,
				installation: state.installation,
				downloadBytes: state.downloadBytes,
				diskBytes: state.diskBytes,
				progress: state.progress,
				error: state.error,
			})),
		)
	}
	private applyInstallation(entry: Entry, installation: LocalListeningInstallation): void {
		entry.state.installation = 'ready'
		entry.state.diskBytes = installation.diskBytes
		entry.state.progress = undefined
		entry.state.error = undefined
	}
	private noteProgress(entry: Entry, progress: LocalListeningInstallProgress): void {
		const before = entry.state.progress
		const percent = (value: LocalListeningInstallProgress | undefined) =>
			value?.downloadedBytes === undefined || !value.totalBytes
				? -1
				: Math.floor((100 * value.downloadedBytes) / value.totalBytes)
		entry.state.progress = progress
		if (before?.step !== progress.step || percent(before) !== percent(progress)) this.emit()
	}

	private checkAvailable(reading = false): void {
		if (this.disposed) throw new ExpectedHostAnswer('Listening is closed.')
		if (this.changing && (!reading || this.changing === 'active'))
			throw new ExpectedHostAnswer(CHANGING)
	}

	/** Explicit action only. A new download never displaces the selected model. */
	async install(id?: string): Promise<LocalListeningState> {
		await this.initialized
		this.checkAvailable()
		const entry = this.entry(id)
		if (entry.state.installation === 'ready') return this.snapshot(entry)
		if (this.installing) {
			if (this.installing.entry === entry) return this.installing.promise
			throw new ExpectedHostAnswer(CHANGING)
		}
		entry.state.installation = 'installing'
		entry.state.error = undefined
		entry.state.progress = { step: 'preparing' }
		const controller = new AbortController()
		this.installController = controller
		const promise = Promise.resolve().then(() => this.download(entry, controller.signal))
		this.installing = { entry, promise }
		this.emit()
		return promise
	}

	private async download(entry: Entry, signal: AbortSignal): Promise<LocalListeningState> {
		try {
			// Saved with the first download, so it stays when the computer's language changes.
			if (this.unsaved) {
				await saveListeningSelection(this.options.directory, {
					modelId: this.modelId,
					language: this.languageCode,
				})
				this.unsaved = false
			}
			const installation = await (this.options.install ?? installLocalListening)({
				directory: entry.directory,
				assets: entry.model.assets,
				revision: entry.model.revision,
				fetch: this.options.fetch,
				signal,
				onProgress: (progress) => this.noteProgress(entry, progress),
			})
			this.applyInstallation(entry, installation)
		} catch (error) {
			entry.state.progress = undefined
			if (error instanceof LocalListeningInstallCancelled || signal.aborted) {
				entry.state.installation = 'missing'
				entry.state.error = undefined
			} else {
				entry.state.installation = 'failed'
				entry.state.error = plainErrorText(error, 'download voice input')
			}
		} finally {
			this.installController = undefined
			this.installing = undefined
			this.emit()
		}
		return this.snapshot(entry)
	}

	async cancelInstall(): Promise<LocalListeningState> {
		await this.initialized
		this.installController?.abort()
		if (this.installing) await this.installing.promise
		return this.snapshot()
	}

	/** Save only validated ids and codes. No file fetch, model load or recording happens here. */
	async select(id: string, language?: string): Promise<LocalListeningState> {
		await this.initialized
		this.checkAvailable()
		const { model, state } = this.entry(id)
		const code = language === undefined ? this.languageFor(model) : language
		if (!model.languages.includes(code))
			throw new ExpectedHostAnswer('Choose a language supported by the voice input model.')
		if (state.installation !== 'ready') throw new ExpectedHostAnswer(NOT_INSTALLED)
		if (id === this.modelId && code === this.languageCode) return this.snapshot()
		if (this.installing) throw new ExpectedHostAnswer(CHANGING)
		if (this.openStreams || this.working) throw new ExpectedHostAnswer(IN_USE)
		this.changing = 'active'
		try {
			await saveListeningSelection(this.options.directory, { modelId: model.id, language: code })
			this.unsaved = false
			await this.stopEngine()
			this.modelId = model.id
			this.languageCode = code
		} finally {
			this.changing = undefined
		}
		this.emit()
		return this.snapshot()
	}

	async uninstall(id?: string): Promise<LocalListeningState> {
		await this.initialized
		this.checkAvailable()
		const entry = this.entry(id)
		const active = entry.model.id === this.modelId
		if (active && (this.openStreams || this.working)) throw new ExpectedHostAnswer(IN_USE)
		if (this.installing && this.installing.entry !== entry) throw new ExpectedHostAnswer(CHANGING)
		this.changing = active ? 'active' : 'other'
		try {
			if (this.installing) await this.cancelInstall()
			if (active) await this.stopEngine()
			const remove = this.options.uninstall ?? uninstallLocalListening
			if (entry.model.id === DEFAULT_LISTENING_MODEL) await remove(entry.directory)
			else await remove(entry.directory, entry.model.assets)
			entry.state.installation = 'missing'
			entry.state.diskBytes = null
			entry.state.progress = undefined
			entry.state.error = undefined
		} finally {
			this.changing = undefined
		}
		this.emit()
		return this.snapshot(entry)
	}

	private readyEngine(): ListeningEngine {
		this.checkAvailable(true)
		const entry = this.entry()
		if (entry.state.installation !== 'ready') throw new ExpectedHostAnswer(NOT_INSTALLED)
		if (!this.engine) {
			const paths = localListeningModelPaths(entry.directory, entry.model.assets)
			this.engine =
				this.options.createEngine?.(paths, this.languageCode) ??
				new WorkerListeningEngine({
					paths,
					language: this.languageCode,
					workerUrl: defaultListeningWorkerUrl(),
				})
			this.emit()
		}
		return this.engine
	}
	private idleMs(): number {
		return this.options.idleUnloadMs ?? DEFAULT_LISTENING_IDLE_UNLOAD_MS
	}
	private armEngineTimer(): void {
		clearTimeout(this.engineTimer)
		this.engineTimer = undefined
		if (this.disposed || !this.engine || this.openStreams > 0 || this.working > 0 || !this.idleMs())
			return
		this.engineTimer = setTimeout(() => {
			void this.stopEngine()
		}, this.idleMs())
	}
	private armRecognizerTimer(): void {
		clearTimeout(this.recognizerTimer)
		this.recognizerTimer = undefined
		if (
			this.disposed ||
			!this.engine ||
			!this.recognizerLoaded ||
			this.working > 0 ||
			!this.idleMs()
		)
			return
		const engine = this.engine
		this.recognizerTimer = setTimeout(() => {
			this.recognizerLoaded = false
			void engine.unloadRecognizer().catch(() => undefined)
		}, this.idleMs())
	}
	private async stopEngine(): Promise<void> {
		clearTimeout(this.engineTimer)
		clearTimeout(this.recognizerTimer)
		this.engineTimer = this.recognizerTimer = undefined
		const engine = this.engine
		this.engine = undefined
		this.warming = undefined
		this.recognizerLoaded = false
		if (engine) {
			this.emit()
			await engine.dispose().catch(() => undefined)
		}
	}

	/** Used by the adapters: a voice-activity stream held for as long as the audio is open. */
	async openVad(): Promise<ListeningVadStream> {
		await this.initialized
		const engine = this.readyEngine()
		clearTimeout(this.engineTimer)
		this.openStreams++
		let stream: ListeningVadStream
		try {
			stream = await engine.openVad()
		} catch (error) {
			this.openStreams--
			this.armEngineTimer()
			throw error
		}
		let closed = false
		return {
			feed: (samples) => stream.feed(samples),
			flush: () => stream.flush(),
			close: () => {
				if (closed) return
				closed = true
				stream.close()
				this.openStreams--
				this.armEngineTimer()
			},
		}
	}

	/** Only an explicit local dictation request opts into this, in parallel with voice detection. */
	async warmRecognizer(signal: AbortSignal): Promise<void> {
		await this.initialized
		if (signal.aborted || this.disposed || this.warming || this.working) return
		const engine = this.readyEngine()
		if (!engine.warmRecognizer || this.recognizerLoaded) {
			this.armRecognizerTimer()
			this.armEngineTimer()
			return
		}
		clearTimeout(this.engineTimer)
		const token = Symbol()
		this.warming = token
		const cancel = () => {
			if (this.warming !== token) return
			this.warming = undefined
			void engine.unloadRecognizer().catch(() => undefined)
			this.armEngineTimer()
		}
		signal.addEventListener('abort', cancel, { once: true })
		try {
			await engine.warmRecognizer()
			if (this.warming !== token) return
			this.warming = undefined
			this.recognizerLoaded = true
			this.armRecognizerTimer()
			this.armEngineTimer()
		} catch {
			// The first real transcription can still load the model on demand.
			cancel()
		} finally {
			signal.removeEventListener('abort', cancel)
		}
	}

	/** Used by the adapters: one recognition on the shared worker. */
	async transcribe(samples: Float32Array, signal: AbortSignal): Promise<string> {
		await this.initialized
		const engine = this.readyEngine()
		clearTimeout(this.engineTimer)
		clearTimeout(this.recognizerTimer)
		// A queued decode owns the worker now. A pending warmup's abort must not kill it.
		this.warming = undefined
		this.working++
		this.recognizerLoaded = true
		this.emit()
		try {
			return await engine.transcribe(samples, signal)
		} finally {
			this.working--
			this.emit()
			this.armRecognizerTimer()
			this.armEngineTimer()
		}
	}

	async dispose(): Promise<void> {
		if (this.disposed) return
		this.installController?.abort()
		await this.stopEngine()
		this.disposed = true
		this.listeners.clear()
	}
}

interface MediaContext {
	readonly signal: AbortSignal
}
interface VoiceActivityEvent {
	readonly timestampMs: number
	readonly type: 'speech_end' | 'speech_start'
}
interface TranscriptEvent {
	readonly language?: string
	readonly text: string
	readonly timestampMs: number
	readonly type: 'final_transcript'
}

/** Rejects when `signal` aborts, so a source that never yields cannot hold a stop request. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
	if (signal.aborted) return Promise.resolve(undefined)
	return new Promise<T | undefined>((resolve, reject) => {
		const onAbort = () => resolve(undefined)
		signal.addEventListener('abort', onAbort, { once: true })
		promise.then(
			(value) => {
				signal.removeEventListener('abort', onAbort)
				resolve(value)
			},
			(error) => {
				signal.removeEventListener('abort', onAbort)
				reject(error)
			},
		)
	})
}

/**
 * Feeds every frame of `frames` through a voice-activity stream, in pieces of at most 100 ms, and
 * reports what the timeline says after each. Shared by the detector and the recognizer so that
 * both see exactly the same boundaries.
 */
export async function pumpFrames(
	service: Pick<LocalListeningService, 'openVad'>,
	frames: AsyncIterable<ListeningFrame>,
	signal: AbortSignal,
	handlers: {
		samples?(samples: Float32Array): void
		events(events: TimelineEvent[], timeline: VadTimeline): void
	},
): Promise<void> {
	if (signal.aborted) return
	const stream = await service.openVad()
	const iterator = frames[Symbol.asyncIterator]()
	let timeline: VadTimeline | undefined
	let fed = 0
	try {
		for (;;) {
			const next = await abortable(iterator.next(), signal)
			if (!next || next.done) break
			const samples = listeningFrameSamples(next.value)
			timeline ??= new VadTimeline(next.value.timestampMs ?? 0)
			handlers.samples?.(samples)
			for (let at = 0; at < samples.length; at += FEED_SAMPLES) {
				if (signal.aborted) return
				const piece = samples.subarray(at, at + FEED_SAMPLES)
				const result = await stream.feed(piece)
				fed += piece.length
				handlers.events(timeline.consume(result, fed), timeline)
			}
		}
		if (timeline && !signal.aborted)
			handlers.events(timeline.consume(await stream.flush(), fed, true), timeline)
	} finally {
		stream.close()
		// Releases a source still waiting for its next frame.
		void iterator.return?.(undefined)?.catch?.(() => undefined)
	}
}

/** Structural @namzu/live VoiceActivityDetector adapter without introducing a Desktop dependency. */
export class LocalVoiceActivityDetector {
	constructor(private readonly service: Pick<LocalListeningService, 'openVad'>) {}
	async *detect(
		frames: AsyncIterable<ListeningFrame>,
		context: MediaContext,
	): AsyncGenerator<VoiceActivityEvent> {
		const out = new AsyncChannel<VoiceActivityEvent>()
		const done = pumpFrames(this.service, frames, context.signal, {
			events: (events) => {
				for (const event of events) out.push({ type: event.type, timestampMs: event.timestampMs })
			},
		}).then(
			() => out.close(),
			(error) => out.fail(error),
		)
		try {
			yield* out
		} finally {
			await done
		}
	}
}

/** Structural @namzu/live SpeechRecognizer adapter: one final transcript per voice-activity segment. */
export class LocalSpeechRecognizer {
	constructor(
		private readonly service: Pick<LocalListeningService, 'openVad' | 'transcribe'> & {
			readonly language?: string
		},
	) {}
	async *transcribe(
		frames: AsyncIterable<ListeningFrame>,
		context: MediaContext,
	): AsyncGenerator<TranscriptEvent> {
		const out = new AsyncChannel<TranscriptEvent>()
		const ring = new SampleRing()
		// Recognitions run one after another, off the frame loop, so frames keep being checked.
		let chain: Promise<void> = Promise.resolve()
		const recognize = (
			segment: NonNullable<Extract<TimelineEvent, { type: 'speech_end' }>['segment']>,
			startMs: number,
			endMs: number,
		) => {
			const samples = utteranceSamples(ring, segment)
			chain = chain.then(async () => {
				if (context.signal.aborted) return
				const text = (await this.service.transcribe(samples, context.signal)).trim()
				if (!text || context.signal.aborted) return
				out.push({
					type: 'final_transcript',
					text,
					language: this.service.language === 'auto' ? undefined : this.service.language,
					// The middle of the segment cannot fall outside the interval the detector reports.
					timestampMs: (startMs + endMs) / 2,
				})
			})
			chain = chain.catch((error) => {
				// A recognition stopped by the caller's own abort is the stop, not a failure.
				if (!context.signal.aborted) out.fail(error)
			})
		}
		const done = pumpFrames(this.service, frames, context.signal, {
			samples: (samples) => ring.push(samples),
			events: (events) => {
				for (const event of events)
					if (event.type === 'speech_end' && event.segment)
						recognize(event.segment, event.startMs, event.timestampMs)
			},
		}).then(
			async () => {
				await chain
				out.close()
			},
			(error) => out.fail(error),
		)
		let failed = false
		try {
			yield* out
		} catch (error) {
			failed = true
			throw error
		} finally {
			// A recognition that failed is said at once: the frames go on until the session is told, so
			// waiting for them here would keep it from ever being told.
			if (!failed) await done
		}
	}
}

export { LOCAL_LISTENING_SAMPLE_RATE }
