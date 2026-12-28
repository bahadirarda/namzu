import type { DictationHelper, DictationTarget } from '@namzu/computer-use'
import {
	liveEditorMayHoldTerminal,
	liveKeyAllowed,
	liveShortcutAllowed,
	liveWheelAllowed,
} from '@namzu/sdk'
import type { DictateCaptureFailure, DictatePillView } from '../shared/dictate-anywhere.js'
import { spaced } from '../shared/spacing.js'
import { VOICE_CUE_MS } from '../shared/voice-cue.js'
import { VoiceChunkRateLimit, readVoiceChunk } from '../shared/voice-input-protocol.js'
import type { DictationTidy } from './dictation-cleanup.js'

/**
 * Speak into any app: one key starts a take, the same key ends it, and the words are typed where the
 * caret was, tidied first when the clean-up is on. Where they cannot be typed they are copied and
 * the pill says why. One take at a time, nothing is sent, and neither Return nor Tab is ever pressed.
 */

/** A take that reaches this long is ended, and what was said is kept. */
export const DICTATION_LIMIT_MS = 120_000
/** How long a note stays; one with a button waits longer for the press. */
/** How long a press waits for the helper before it is given up. */
export const DICTATION_ARM_MS = 3_000
/** How long the end of the sound is waited for from the pill's page, which normally takes a moment. */
export const DICTATION_TAIL_MS = 1_000
export const DICTATION_NOTE_MS = 5_000
export const DICTATION_BUTTON_NOTE_MS = 10_000
/** The longest part typed at once, in UTF-16 units. */
export const DICTATION_PART = 2_000
/** How long the keys that ended a take are waited for, and how often they are asked about. */
const RELEASE_WAIT_MS = 3_000
const RELEASE_POLL_MS = 40
/** How long one part may take to be accepted by the helper. */
const PART_DEADLINE_MS = 4_000

export const DICTATION_NOTES = {
	password: 'Not in a password field.',
	unknown: 'This field could not be read.',
	model: 'Voice needs its model first.',
	busy: 'The microphone is already in use.',
	microphone: 'The microphone is not available.',
	helper: 'Namzu Computer Use did not answer.',
	silence: 'No speech was heard.',
	failed: 'Voice stopped working.',
	moved: 'You moved. Copied to the clipboard.',
	field: 'No text field. Copied to the clipboard.',
	terminal: 'Not where a terminal can be. Copied.',
	remote: 'Not into a remote desktop. Copied.',
	denied: 'This app is off limits. Copied.',
	accessibility: 'Accessibility is off. Copied.',
	partway: 'Stopped partway. All of it was copied.',
	untyped: 'Could not type it. Copied.',
	clipboard: 'Could not copy your words.',
} as const

/** A note that says why the words were copied instead of typed. */
type CopyReason =
	| 'moved'
	| 'field'
	| 'terminal'
	| 'remote'
	| 'denied'
	| 'accessibility'
	| 'partway'
	| 'untyped'

/** The field of one of Namzu's own windows that had the keyboard as a take began. */
export interface OwnDictationField {
	readonly kind: 'text' | 'password' | 'terminal' | 'none'
	/** Whether the same field still has the keyboard, and what stands before its caret. */
	place(): Promise<{ readonly same: boolean; readonly before?: string }>
	insert(text: string): Promise<void>
}

/** The recognition of one take: audio goes in, words come out, `finish` works out the last ones. */
export interface DictationSession {
	push(samples: Float32Array): void
	finish(): Promise<void>
	stop(): Promise<void>
}

export interface DictateAnywhereOptions {
	/** The Mac or the Windows helper; undefined where there is none. */
	helper:
		| Pick<
				DictationHelper,
				'target' | 'place' | 'personActing' | 'type' | 'done' | 'quietSound' | 'restoreSound'
		  >
		| undefined
	/** Namzu's own process, which is never typed into with keys. */
	ownPid: number
	/** The field of a Namzu window that has the keyboard; undefined while another app does. */
	own(): Promise<OwnDictationField | undefined>
	/** Whether the local speech model is installed. Nothing is ever downloaded from here. */
	engineReady(): Promise<boolean>
	/** Another voice of Namzu has the microphone. */
	microphoneBusy(): boolean
	openSession(events: {
		words(text: string): void
		failed(error: unknown): void
	}): DictationSession
	/** The applications computer use must not touch. Rejects where the list cannot be read. */
	deniedApps(): Promise<readonly string[]>
	copy(text: string): Promise<void>
	show(view: DictatePillView): void
	/** Takes Escape from every app until the returned function is called. */
	holdEscape(pressed: () => void): () => void
	openVoiceSettings(): void
	openAccessibilitySettings(): void
	/** The microphone the person chose; undefined is the system default. */
	microphone(): string | undefined
	/** Tidies what was said; undefined while the clean-up is off. */
	cleanup?(): DictationTidy | undefined
	/** Whether the computer's sound is muted while a take listens. */
	muteSound?(): boolean
	/** Whether a take starts and ends with a short sound. */
	sounds?(): boolean
	/** Plays the sound of a take that stopped listening. */
	endSound?(): void
	now?(): number
	record?(operation: string, error: unknown): void
}

type Place =
	| { readonly kind: 'own'; readonly field: OwnDictationField }
	| { readonly kind: 'other'; readonly target: DictationTarget }

interface Take {
	readonly id: number
	readonly abort: AbortController
	readonly limit: VoiceChunkRateLimit
	readonly words: string[]
	state: 'arming' | 'listening' | 'writing'
	place?: Place
	session?: DictationSession
	releaseEscape?: () => void
	timer?: ReturnType<typeof setTimeout>
	/** The page lost its microphone: with nothing heard, that is what is said. */
	microphoneLost?: boolean
	/** Set while the page has yet to send the end of the sound; calling it says that it has. */
	tail?: () => void
	/** The page's microphone is open: the take has a sound to end with. */
	opened?: boolean
	/** Waits for the start sound to be over before the computer is muted. */
	quietAfter?: ReturnType<typeof setTimeout>
	/** Set while the computer is muted, or being muted, for this take. */
	quieted?: AbortController
}

/** Why an app is not typed into, judged by both names it goes by. */
export function dictationRefusal(
	app: { readonly app?: string; readonly file?: string },
	deniedApps: readonly string[],
): 'denied' | 'remote' | 'terminal' | 'untyped' | undefined {
	const names = [app.app, app.file].filter((name): name is string => !!name)
	if (!names.length) return 'untyped'
	if (names.some((name) => !liveWheelAllowed(name, deniedApps))) return 'denied'
	if (names.some((name) => !liveShortcutAllowed(name))) return 'remote'
	// A person's own words go into a browser page like anywhere else.
	const typed = (name: string) =>
		liveKeyAllowed(name, 'a', { browserWindows: 'act', terminalChecked: true })
	return names.every(typed) ? undefined : 'terminal'
}

/** The text in parts of at most `limit` UTF-16 units, never cut inside a character. */
export function dictationParts(text: string, limit = DICTATION_PART): string[] {
	const parts: string[] = []
	let part = ''
	for (const { segment } of new Intl.Segmenter().segment(text)) {
		// One cluster longer than a whole part is cut by code point.
		for (const piece of segment.length > limit ? [...segment] : [segment]) {
			if (part && part.length + piece.length > limit) {
				parts.push(part)
				part = ''
			}
			part += piece
		}
	}
	if (part) parts.push(part)
	return parts
}

/** The finished pieces of one take as one text, without a line break or a control character. */
export function dictatedText(words: readonly string[]): string {
	return words
		.reduce((all, next) => (all ? `${all}${spaced(all, next) ? ' ' : ''}${next}` : next), '')
		.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
		.trim()
}

const codeOf = (error: unknown): string =>
	error && typeof error === 'object' && 'code' in error ? String(error.code) : ''

/** What the helper refuses with before the first character, and what that means to the person. */
const REFUSED_UNTYPED: Readonly<Record<string, CopyReason>> = {
	accessibility_denied: 'accessibility',
	visual_terminal: 'terminal',
	visual_owner: 'moved',
	visual_input: 'moved',
	visual_secure: 'moved',
	visual_surface: 'untyped',
	visual_locked: 'untyped',
	visual_held: 'untyped',
	visual_frame: 'untyped',
	visual_event: 'untyped',
	bad_request: 'untyped',
	unknown_command: 'untyped',
	// Nothing was asked of the helper.
	unavailable: 'untyped',
	disabled: 'untyped',
	launch_failed: 'untyped',
	compiler_missing: 'untyped',
}

export class DictateAnywhere {
	private take: Take | undefined
	private next = 0
	private note: ReturnType<typeof setTimeout> | undefined

	constructor(private readonly options: DictateAnywhereOptions) {}

	/** A take has the microphone. */
	get listening(): boolean {
		return this.take?.state === 'listening'
	}

	/** A take is under way, from the press to the last character. */
	get active(): boolean {
		return this.take !== undefined
	}

	/** Names the take under way, if any. */
	get current(): number | undefined {
		return this.take?.id
	}

	/** The one key: starts a take, and ends the one that is listening. */
	press(): void {
		const take = this.take
		if (!take) this.begin()
		else this.end()
	}

	/** Starts a take and returns what names it, unless one is under way. */
	begin(): number | undefined {
		if (this.take) return undefined
		this.clearNote()
		const take: Take = {
			id: ++this.next,
			abort: new AbortController(),
			limit: new VoiceChunkRateLimit(this.options.now),
			words: [],
			state: 'arming',
		}
		this.take = take
		void this.arm(take).catch((error) => {
			this.options.record?.('dictateAnywhere', error)
			if (this.take === take) this.tell(DICTATION_NOTES.helper)
		})
		return take.id
	}

	/** The person has finished speaking. A take that has not begun to listen is dropped. */
	end(): void {
		const take = this.take
		if (!take || take.state === 'writing') return
		if (take.state === 'arming') {
			this.cancel()
			return
		}
		take.state = 'writing'
		this.stopListening(take)
		// Waited for from before the page is told to close its microphone.
		const rest = this.tail(take)
		this.options.show({ state: 'writing' })
		void rest
			.then(() => this.write(take))
			.catch((error) => {
				this.options.record?.('dictateAnywhere', error)
				if (this.take === take) this.tell(DICTATION_NOTES.failed)
			})
	}

	/** Drops the take: nothing is typed or copied. */
	cancel(): void {
		const take = this.take
		if (!take) return
		this.drop(take)
		this.options.show({ state: 'idle' })
	}

	/** The screen locks or the computer sleeps. */
	interrupt(): void {
		this.clearNote()
		this.cancel()
		this.options.show({ state: 'idle' })
	}

	/** Another voice of Namzu takes the microphone: this take ends and keeps its words. */
	yieldMicrophone(): void {
		if (this.take?.state !== 'writing') this.end()
	}

	/**
	 * The page's microphone is open. The computer is muted from here, once the start sound is over,
	 * until the take stops listening.
	 */
	captureOpened(id: unknown): void {
		const take = this.take
		if (!take || take.id !== id || take.state !== 'listening' || take.opened) return
		take.opened = true
		if (!this.options.helper?.quietSound || !this.options.muteSound?.()) return
		if (this.options.sounds?.()) take.quietAfter = setTimeout(() => this.quiet(take), VOICE_CUE_MS)
		else this.quiet(take)
	}

	audio(id: unknown, value: unknown): void {
		const take = this.take
		if (!take || take.id !== id || (take.state !== 'listening' && !take.tail)) return
		const samples = readVoiceChunk(value)
		if (!take.limit.take(samples.length)) {
			this.tell(DICTATION_NOTES.failed)
			return
		}
		take.session?.push(samples)
	}

	/** The page has sent all that it heard of a take that ended. */
	captureEnded(id: unknown): void {
		if (this.take?.id === id) this.take?.tail?.()
	}

	/** The pill's page is gone: what it had sent is still written, without waiting for more. */
	pageGone(): void {
		if (this.take?.state === 'listening') this.captureFailed(this.take.id, 'unavailable')
		this.take?.tail?.()
	}

	/** The page could not record, or stopped recording. What was heard before that is still written. */
	captureFailed(id: unknown, kind: DictateCaptureFailure): void {
		const take = this.take
		if (!take || take.id !== id || take.state !== 'listening') return
		this.options.record?.('dictateAnywhereCapture', kind)
		take.microphoneLost = true
		this.end()
	}

	/** The note's button. */
	openSettings(): void {
		this.clearNote()
		this.options.show({ state: 'idle' })
		this.options.openAccessibilitySettings()
	}

	dispose(): void {
		this.clearNote()
		if (this.take) this.drop(this.take)
	}

	private async arm(take: Take): Promise<void> {
		const gone = () => this.take !== take
		const installed = await this.options.engineReady()
		if (gone()) return
		if (!installed) {
			this.tell(DICTATION_NOTES.model)
			this.options.openVoiceSettings()
			return
		}
		if (this.options.microphoneBusy()) return this.tell(DICTATION_NOTES.busy)
		const field = await this.options.own()
		if (gone()) return
		if (field) {
			if (field.kind === 'password') return this.tell(DICTATION_NOTES.password)
			take.place = { kind: 'own', field }
		} else {
			if (!this.options.helper) return this.tell(DICTATION_NOTES.helper)
			// A helper still being built answers minutes later: a microphone must not open that long
			// after the press.
			take.timer = setTimeout(() => this.tell(DICTATION_NOTES.helper), DICTATION_ARM_MS)
			const target = await this.options.helper.target(take.abort.signal)
			if (gone()) return
			clearTimeout(take.timer)
			// Neither is listened in: an unreadable field may be a password field.
			if (target.field === 'password' || target.field === 'unknown')
				return this.tell(DICTATION_NOTES[target.field])
			take.place = { kind: 'other', target }
		}
		this.listen(take)
	}

	private listen(take: Take): void {
		// The helper can have taken long enough for another voice to start.
		if (this.options.microphoneBusy()) {
			this.tell(DICTATION_NOTES.busy)
			return
		}
		take.session = this.options.openSession({
			words: (text) => take.words.push(text),
			failed: (error) => {
				this.options.record?.('dictateAnywhere', error)
				if (this.take === take) this.tell(DICTATION_NOTES.failed)
			},
		})
		take.releaseEscape = this.options.holdEscape(() => this.cancel())
		take.timer = setTimeout(() => this.end(), DICTATION_LIMIT_MS)
		take.state = 'listening'
		const microphone = this.options.microphone()
		this.options.show({
			state: 'listening',
			take: take.id,
			...(microphone ? { microphone } : {}),
			...(this.options.sounds?.() ? { sounds: true as const } : {}),
		})
	}

	/** A helper that cannot is left at that: nothing is said and nothing changes. */
	private quiet(take: Take): void {
		const quieted = new AbortController()
		take.quieted = quieted
		void this.options.helper?.quietSound?.(quieted.signal).catch((error) => {
			if (!quieted.signal.aborted) this.options.record?.('dictateAnywhereSound', error)
		})
	}

	/** Puts the sound back, then plays the end sound where the microphone was open. Once per take. */
	private stopQuiet(take: Take): void {
		clearTimeout(take.quietAfter)
		const { quieted, opened } = take
		take.quieted = undefined
		take.opened = false
		let restored: Promise<void> | undefined
		if (quieted) {
			quieted.abort()
			restored = this.options.helper
				?.restoreSound?.()
				.catch((error) => this.options.record?.('dictateAnywhereSound', error))
		}
		if (!opened || !this.options.sounds?.()) return
		const play = () => this.options.endSound?.()
		if (restored) void restored.then(play)
		else play()
	}

	/** Ends when the page has sent the end of the sound: the last word is still on its way. */
	private tail(take: Take): Promise<void> {
		return new Promise((resolve) => {
			const over = () => {
				clearTimeout(late)
				take.tail = undefined
				resolve()
			}
			// A page that cannot answer must not keep the words.
			const late = setTimeout(over, DICTATION_TAIL_MS)
			take.tail = over
		})
	}

	private async write(take: Take): Promise<void> {
		if (this.take !== take) return
		await take.session?.finish()
		if (this.take !== take) return
		const said = dictatedText(take.words)
		if (!said) {
			this.tell(take.microphoneLost ? DICTATION_NOTES.microphone : DICTATION_NOTES.silence)
			return
		}
		if (!take.place) {
			this.tell(DICTATION_NOTES.failed)
			return
		}
		const text = await this.tidied(take, said)
		if (this.take !== take) return
		const reason =
			take.place.kind === 'own'
				? await this.writeOwn(take, take.place.field, text)
				: await this.writeOther(take, take.place.target, text).finally(() => this.done())
		if (this.take !== take) return
		if (!reason) {
			this.drop(take)
			this.options.show({ state: 'idle' })
			return
		}
		try {
			await this.options.copy(text)
		} catch (error) {
			this.options.record?.('dictateAnywhereCopy', error)
			if (this.take === take) this.tell(DICTATION_NOTES.clipboard)
			return
		}
		if (this.take !== take) return
		this.tell(DICTATION_NOTES[reason], reason === 'accessibility')
	}

	/**
	 * What was said, tidied when the clean-up is on. Escape meanwhile leaves it as it was said,
	 * and is held only for as long as that takes.
	 */
	private async tidied(take: Take, said: string): Promise<string> {
		const tidy = this.options.cleanup?.()
		if (!tidy) return said
		const skip = new AbortController()
		take.releaseEscape = this.options.holdEscape(() => skip.abort())
		try {
			return await tidy(said, AbortSignal.any([take.abort.signal, skip.signal]))
		} finally {
			// A take dropped meanwhile has released it already.
			take.releaseEscape?.()
			take.releaseEscape = undefined
		}
	}

	/** Into a field of Namzu's own window. Undefined once it is written. */
	private async writeOwn(
		take: Take,
		field: OwnDictationField,
		text: string,
	): Promise<CopyReason | undefined> {
		if (field.kind === 'terminal') return 'terminal'
		if (field.kind !== 'text') return 'field'
		try {
			const place = await field.place()
			if (!place.same) return 'moved'
			if (this.take !== take) return undefined
			await field.insert(`${spaced(place.before ?? '', text) ? ' ' : ''}${text}`)
			return undefined
		} catch (error) {
			this.options.record?.('dictateAnywhereInsert', error)
			return 'untyped'
		}
	}

	/** Into another app, as key events. Undefined once all of it went out. */
	private async writeOther(
		take: Take,
		target: DictationTarget,
		text: string,
	): Promise<CopyReason | undefined> {
		const helper = this.options.helper
		if (!helper) return 'untyped'
		if (!target.accessibility) return 'accessibility'
		const { signal } = take.abort
		let denied: readonly string[]
		let place: Awaited<ReturnType<typeof helper.place>>
		try {
			// The press that ended the take is the person's own input: it has to be over before the
			// person's actions are counted from.
			for (let waited = 0; waited < RELEASE_WAIT_MS; waited += RELEASE_POLL_MS) {
				if (!(await helper.personActing(signal))) break
				await new Promise((resolve) => setTimeout(resolve, RELEASE_POLL_MS))
			}
			place = await helper.place(target.token, signal)
			if (!place.accessibility) return 'accessibility'
			if (!place.same) return 'moved'
			denied = await this.options.deniedApps()
		} catch (error) {
			this.options.record?.('dictateAnywherePlace', error)
			return 'untyped'
		}
		const refusal = dictationRefusal(target, denied)
		if (refusal) return refusal
		if (target.terminal) return 'terminal'
		const { pid, windowId } = target
		if (place.field !== 'text' || pid === undefined || windowId === undefined) return 'field'
		const editor = [target.app, target.file].some(
			(name) => !!name && liveEditorMayHoldTerminal(name),
		)
		const lead = place.before !== undefined && spaced(place.before, text) ? ' ' : ''
		const parts = dictationParts(`${lead}${text}`)
		for (const [index, part] of parts.entries()) {
			if (this.take !== take) return undefined
			try {
				const sent = await helper.type(
					{
						windowId,
						pid,
						text: part,
						expiresAt: (this.options.now ?? Date.now)() + PART_DEADLINE_MS,
						exclude: [this.options.ownPid],
						dictation: target.token,
						...(editor ? { editor: true } : {}),
						...(index === 0 ? { actionRevision: place.actionRevision } : { continues: true }),
					},
					signal,
				)
				if (sent.typed < part.length) return 'partway'
			} catch (error) {
				this.options.record?.('dictateAnywhereType', error)
				const refused = REFUSED_UNTYPED[codeOf(error)]
				// Without a refusal's own word, some of it may have gone out.
				if (!refused) return 'partway'
				return index === 0 ? refused : 'partway'
			}
		}
		return undefined
	}

	/** Lets go of what the helper watched for a take that was being written. */
	private done(): void {
		void this.options.helper
			?.done?.()
			.catch((error) => this.options.record?.('dictateAnywhere', error))
	}

	private stopListening(take: Take): void {
		this.stopQuiet(take)
		take.releaseEscape?.()
		take.releaseEscape = undefined
		if (take.timer) clearTimeout(take.timer)
		take.timer = undefined
	}

	private drop(take: Take): void {
		if (this.take === take) this.take = undefined
		this.stopListening(take)
		take.abort.abort()
		void take.session?.stop().catch((error) => this.options.record?.('dictateAnywhere', error))
	}

	/** Ends whatever is under way and says one line. */
	private tell(text: string, settings = false): void {
		if (this.take) this.drop(this.take)
		this.clearNote()
		this.options.show({
			state: 'note',
			text,
			...(settings ? { settings: true as const } : {}),
		})
		this.note = setTimeout(
			() => {
				this.note = undefined
				this.options.show({ state: 'idle' })
			},
			settings ? DICTATION_BUTTON_NOTE_MS : DICTATION_NOTE_MS,
		)
	}

	private clearNote(): void {
		if (this.note) clearTimeout(this.note)
		this.note = undefined
	}
}
