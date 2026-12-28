import type {
	ActionDelivery,
	ComputerUseAction,
	ComputerUseResult,
	UiActResult,
	UiElement,
	UiElementAction,
	UiSnapshot,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
} from '@namzu/sdk'
import {
	SECRET_FIELD_NAME,
	describeAction,
	describeControlAction,
	plainControlName,
	plainTitle,
} from './redact.js'
import type { TrailMode, TrailRow, TrailSink, TrailVerdict } from './types.js'

export interface TrailRecorderOptions {
	readonly sink: TrailSink
	readonly mode: () => TrailMode
	readonly now?: () => Date
}

interface Known {
	readonly name: string
	readonly role: string
}

const MAX_KNOWN = 2000

function verdictOf(delivery: ActionDelivery | undefined, ok: boolean): TrailVerdict {
	if (delivery === 'delivered_verified') return 'confirmed'
	if (delivery === 'not_delivered') return 'not_sent'
	if (delivery === 'delivered_unverified') return 'sent'
	return ok ? 'sent' : 'failed'
}

function oneLine(text: string | undefined): string | undefined {
	if (!text) return undefined
	const clean = plainTitle(text)
	return clean === '' ? undefined : clean
}

/**
 * Turns what the host did into rows. It remembers which window a capture
 * belonged to and which control a ref named, so a row can say "clicked" and
 * also where; it never keeps values, text fields or the page's content.
 */
export class TrailRecorder {
	private readonly windows = new Map<string, WindowInfo>()
	private readonly controls = new Map<string, Known>()
	private lastSnapshot: { app?: string; window?: string } = {}

	constructor(private readonly options: TrailRecorderOptions) {}

	get enabled(): boolean {
		return this.options.mode() !== 'off'
	}

	get pictures(): boolean {
		return this.options.mode() === 'pictures'
	}

	noteCapture(captureId: string, window: WindowInfo): void {
		this.windows.set(captureId, window)
		if (this.windows.size > 50) {
			const oldest = this.windows.keys().next().value
			if (oldest !== undefined) this.windows.delete(oldest)
		}
	}

	noteSnapshot(snapshot: UiSnapshot): void {
		this.lastSnapshot = {
			...(snapshot.app ? { app: snapshot.app } : {}),
			...(snapshot.title ? { window: plainTitle(snapshot.title) } : {}),
		}
		const walk = (el: UiElement): void => {
			const name = plainControlName(el.name, el.role, el.states)
			// A field first seen as ordinary and marked as secret later must not keep its name.
			if (
				el.ref !== '' &&
				(name === SECRET_FIELD_NAME || (el.name !== '' && !this.controls.has(el.ref)))
			) {
				if (this.controls.size >= MAX_KNOWN && !this.controls.has(el.ref)) {
					const oldest = this.controls.keys().next().value
					if (oldest !== undefined) this.controls.delete(oldest)
				}
				this.controls.set(el.ref, { name, role: el.role })
			}
			for (const child of el.children ?? []) walk(child)
		}
		walk(snapshot.root)
	}

	screen(action: ComputerUseAction, result: ComputerUseResult | undefined, picture?: Uint8Array) {
		if (!this.enabled) return
		const looked = action.type === 'screenshot' || action.type === 'cursor_position'
		const ok = result !== undefined
		const delivery = result?.type === 'ok' ? result.delivery : undefined
		const detail = result?.type === 'ok' ? result.detail : undefined
		this.write(
			{
				action: describeAction(action),
				verdict: looked && ok ? 'looked' : verdictOf(delivery, ok),
				...this.noteOf(detail, delivery, ok),
			},
			picture,
		)
	}

	window(
		captureId: string,
		action: WindowInputAction,
		result: WindowInputResult | undefined,
		failed: boolean,
	): void {
		if (!this.enabled) return
		const info = this.windows.get(captureId)
		const delivery = result ? result.delivery : undefined
		this.write({
			action: describeAction(action),
			verdict: failed ? 'failed' : verdictOf(delivery, true),
			...(info ? { app: info.app, window: plainTitle(info.title) } : {}),
			...this.noteOf(result?.detail, delivery, !failed),
		})
	}

	capture(window: WindowInfo, picture?: Uint8Array): void {
		if (!this.enabled) return
		this.write(
			{
				action: 'looked at a window',
				verdict: 'looked',
				app: window.app,
				window: plainTitle(window.title),
			},
			picture,
		)
	}

	control(
		ref: string,
		action: UiElementAction,
		value: string | undefined,
		result: UiActResult | undefined,
	): void {
		if (!this.enabled) return
		const known = this.controls.get(ref)
		this.write({
			action: describeControlAction(action, value),
			verdict: result === undefined ? 'failed' : verdictOf(result.delivery, result.ok),
			...(this.lastSnapshot.app ? { app: this.lastSnapshot.app } : {}),
			...(this.lastSnapshot.window ? { window: this.lastSnapshot.window } : {}),
			...(known ? { control: known.name, role: known.role } : {}),
			...(result && !result.ok ? this.noteOf(result.detail, result.delivery, false) : {}),
		})
	}

	/** A file chosen in an Open or Save window. Neither its path nor the window's words are kept. */
	filePick(result: UiActResult | undefined): void {
		if (!this.enabled) return
		this.write({
			action: 'chose a file',
			verdict: result === undefined ? 'failed' : verdictOf(result.delivery, result.ok),
		})
	}

	private noteOf(
		detail: string | undefined,
		delivery: ActionDelivery | undefined,
		ok: boolean,
	): { note?: string } {
		if (ok && delivery !== 'not_delivered') return {}
		const note = oneLine(detail)
		return note ? { note } : {}
	}

	private write(row: Omit<TrailRow, 'at'>, picture?: Uint8Array): void {
		const full: TrailRow = { at: (this.options.now?.() ?? new Date()).toISOString(), ...row }
		const withPicture = this.pictures && picture !== undefined
		try {
			const pending = this.options.sink.record(
				full,
				withPicture ? { data: picture, mimeType: 'image/png' } : undefined,
			)
			if (pending) void pending.catch(() => {})
		} catch {
			// A trail that cannot be written never stops the work it describes.
		}
	}
}
