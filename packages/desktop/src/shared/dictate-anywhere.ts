import type { CatalogueOption } from './settings-catalogue.js'

/**
 * Speaking into any app: what the small pill at the bottom of the screen shows, and what its page
 * says back. The page records and draws; main turns the audio into words and decides where they go.
 */
/** Why the page's microphone could not be used, as the capture there names it. */
export type DictateCaptureFailure = 'denied' | 'missing' | 'busy' | 'unavailable'

export type DictatePillView =
	/** Nothing is shown. */
	| { state: 'idle' }
	/**
	 * The page's microphone is open and sends what it hears under `take`. `sounds`: the start sound
	 * plays as it opens, with the microphone held back until it is over.
	 */
	| { state: 'listening'; take: number; microphone?: string; sounds?: true }
	/** The microphone is closed and the words are being worked out and written. */
	| { state: 'writing' }
	/** One line about what did not happen. `settings`: with a button to System Settings. */
	| { state: 'note'; text: string; settings?: true }

export interface DictatePillApi {
	/** The view as it is when the page has loaded. */
	ready(): Promise<DictatePillView>
	onView(listener: (view: DictatePillView) => void): () => void
	/** Plays the end sound each time main asks for it. */
	onEndSound(listener: () => void): () => void
	/** The take's microphone is open, and its start sound, where there is one, has begun. */
	listening(take: number): void
	audio(take: number, samples: Float32Array): void
	/** The take's microphone is closed and all that it heard has been sent. */
	ended(take: number): void
	failed(take: number, kind: DictateCaptureFailure): void
	/** The button of a note: opens System Settings where Accessibility is given. */
	settings(): void
	/** How wide the note is, so that the window is no wider. */
	width(pixels: number): void
}

/** The held keys Windows offers, by their saved value, as its keyboards name them. */
const WINDOWS_HOLD_LABELS: Readonly<Record<string, string>> = {
	off: 'Off',
	'right-control': 'Right Ctrl',
	'right-shift': 'Right Shift',
}

/** Of the keys that can be held, the ones this system offers; the Mac offers them all. */
export function holdKeyChoices(
	platform: string | undefined,
	options: readonly CatalogueOption[],
): readonly CatalogueOption[] {
	if (platform !== 'win32') return options
	return options.flatMap((option) => {
		const label = WINDOWS_HOLD_LABELS[option.value]
		return label ? [{ ...option, label }] : []
	})
}

/** The systems speaking into another app is on; before the host has named its own, it is taken for one. */
export function dictatesAnywhere(platform: string | undefined): boolean {
	return platform === undefined || platform === 'darwin' || platform === 'win32'
}

/**
 * Whether a key is chosen that speaks into another app here: the shortcut, or a held key this system
 * watches. Without one no take into another app can begin.
 */
export function dictationKeyChosen(
	platform: string | undefined,
	options: readonly CatalogueOption[],
	saved: { readonly shortcut?: string; readonly holdKey?: string },
): boolean {
	if (saved.shortcut) return true
	return holdKeyChoices(platform, options).some(
		(option) => option.value === saved.holdKey && option.value !== 'off',
	)
}

export const DICTATE_PILL = { width: 72, height: 30 } as const
export const DICTATE_NOTE = { width: 304, height: 32 } as const
