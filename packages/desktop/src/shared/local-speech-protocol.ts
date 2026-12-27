/** Desktop-owned speech. No project tools, credentials or cloud requests enter this protocol. */
export const LOCAL_SPEECH_PREVIEW_TEXT =
	'Merhaba! Ben Namzu. Türkçe seslendirme bu cihazda çalışıyor.'
export const LOCAL_SPEECH_MODEL_BYTES = 34_389_147
export const LOCAL_SPEECH_MAX_TEXT = 8_000
export const LOCAL_SPEECH_SAMPLE_RATE = 24_000

/** The idle times the Speech settings offer: 1, 5 and 15 minutes, or never (zero). */
export const LOCAL_SPEECH_IDLE_UNLOAD_SECONDS = [60, 300, 900, 0] as const
export type LocalSpeechIdleUnloadSeconds = (typeof LOCAL_SPEECH_IDLE_UNLOAD_SECONDS)[number]

export const LOCAL_SPEECH_LANGUAGES = {
	'ema-lightning': 'tr',
	'piper-en-us-ljspeech': 'en',
	'piper-en-gb-alba': 'en',
	'piper-de-de-thorsten': 'de',
	'piper-es-es-davefx': 'es',
	'piper-fr-fr-siwis': 'fr',
	'piper-it-it-paola': 'it',
	'piper-pt-br-faber': 'pt',
} as const
export type LocalSpeechEngine = keyof typeof LOCAL_SPEECH_LANGUAGES
export type LocalSpeechLanguage = (typeof LOCAL_SPEECH_LANGUAGES)[LocalSpeechEngine]

const samples: Record<LocalSpeechLanguage, string> = {
	tr: LOCAL_SPEECH_PREVIEW_TEXT,
	en: 'Hello! I’m Namzu. This voice is running on your device.',
	de: 'Hallo! Ich bin Namzu. Diese Stimme läuft auf deinem Gerät.',
	es: '¡Hola! Soy Namzu. Esta voz funciona en tu dispositivo.',
	fr: 'Bonjour ! Je suis Namzu. Cette voix fonctionne sur votre appareil.',
	it: 'Ciao! Sono Namzu. Questa voce funziona sul tuo dispositivo.',
	pt: 'Olá! Eu sou Namzu. Esta voz funciona no seu dispositivo.',
}
export function localSpeechPreview(language: LocalSpeechLanguage): string {
	return samples[language]
}

export function localSpeechEngine(value: unknown): LocalSpeechEngine {
	if (typeof value !== 'string' || !Object.hasOwn(LOCAL_SPEECH_LANGUAGES, value))
		throw new Error('Unsupported local speech engine.')
	return value as LocalSpeechEngine
}
export interface LocalSpeechSettings {
	enabled: boolean
	language: LocalSpeechLanguage
	engine: LocalSpeechEngine
	/** Zero keeps an already loaded model in memory. */
	idleUnloadSeconds: LocalSpeechIdleUnloadSeconds
}
export const DEFAULT_LOCAL_SPEECH_SETTINGS: Readonly<LocalSpeechSettings> = {
	enabled: false,
	language: 'tr',
	engine: 'ema-lightning',
	idleUnloadSeconds: 300,
}
/** The voice a person who never chose one starts with, from the system's languages in order. */
export function localSpeechSystemVoice(
	languages: readonly string[],
): Pick<LocalSpeechSettings, 'engine' | 'language'> {
	const [primary, region] = (languages[0] ?? '').toLowerCase().split(/[-_]/u)
	const voices = Object.keys(LOCAL_SPEECH_LANGUAGES) as LocalSpeechEngine[]
	const engine =
		primary === 'en' && region === 'gb'
			? 'piper-en-gb-alba'
			: // A language none of the voices speaks reads in English.
				(voices.find((id) => LOCAL_SPEECH_LANGUAGES[id] === primary) ?? 'piper-en-us-ljspeech')
	return { engine, language: LOCAL_SPEECH_LANGUAGES[engine] }
}
export interface LocalSpeechResources {
	modelDownloadBytes: number
	/** Exact retained wheel bytes after installation; unknown before installation. */
	runtimeDownloadBytes: number | null
	diskBytes: number | null
	/** Current worker process resident memory, excluding the Desktop and system Python. */
	ramBytes: number | null
	/** Worker CPU usage as a percentage of one CPU core. */
	cpuPercent: number | null
	/** The current implementation runs on CPU and allocates no model GPU memory. */
	vramBytes: null
	firstAudioMs: number | null
	measuredAt: string | null
}
/** Where a running download is, so the person sees it moving. Present only while installing. */
export interface LocalSpeechInstallProgress {
	step: 'preparing' | 'downloading' | 'checking'
	/** Voice bytes received so far; only while `step` is `downloading`. */
	downloadedBytes?: number
	totalBytes?: number
}
export interface LocalSpeechState {
	settings: LocalSpeechSettings
	installation: 'missing' | 'installing' | 'ready' | 'failed'
	worker: 'unloaded' | 'loading' | 'ready' | 'speaking'
	device: 'cpu'
	resources: LocalSpeechResources
	progress?: LocalSpeechInstallProgress
	error?: string
}
export interface LocalSpeechSpeakInput {
	requestId: string
	/** Main verifies the conversation belongs to the requesting window. Absent only for preview. */
	sessionId?: string
	text: string
	language: LocalSpeechLanguage
}
export type LocalSpeechEvent =
	| { type: 'state'; state: LocalSpeechState }
	| {
			type: 'audio'
			requestId: string
			sequence: number
			sampleRate: 24000
			format: 'pcm_s16le'
			channels: 1
			pcmBase64: string
	  }
	| { type: 'end'; requestId: string; reason: 'completed' | 'cancelled' }
	| { type: 'error'; requestId: string; message: string }

export function localSpeechSettings(
	value: unknown,
	base: LocalSpeechSettings = { ...DEFAULT_LOCAL_SPEECH_SETTINGS },
): LocalSpeechSettings {
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('Invalid local speech settings.')
	const record = value as Record<string, unknown>
	const keys = new Set(['enabled', 'language', 'engine', 'idleUnloadSeconds'])
	if (Object.keys(record).some((key) => !keys.has(key)))
		throw new Error('Invalid local speech setting.')
	if ('enabled' in record && typeof record.enabled !== 'boolean')
		throw new Error('Invalid local speech preference.')
	const engine = localSpeechEngine('engine' in record ? record.engine : base.engine)
	const language = 'language' in record ? record.language : base.language
	if (language !== LOCAL_SPEECH_LANGUAGES[engine])
		throw new Error(
			engine === 'ema-lightning'
				? 'EMA Lightning supports Turkish only.'
				: 'Choose a language supported by this voice.',
		)
	if (
		'idleUnloadSeconds' in record &&
		!(LOCAL_SPEECH_IDLE_UNLOAD_SECONDS as readonly unknown[]).includes(record.idleUnloadSeconds)
	)
		throw new Error('Invalid local speech memory preference.')
	return { ...base, ...record } as LocalSpeechSettings
}

export function localSpeechRequestId(value: unknown): string {
	if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
		throw new Error('Invalid local speech request.')
	return value
}

export function localSpeechText(value: unknown): string {
	if (typeof value !== 'string' || !value.trim() || value.length > LOCAL_SPEECH_MAX_TEXT)
		throw new Error('Speech text must contain between 1 and 8,000 characters.')
	return value
}
