import { lstatSync } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import { macAccessibilityName } from '@namzu/computer-use'
import type { NativeImage } from 'electron'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { MacHelperStatus } from '../shared/protocol.js'

interface HelperHost {
	read(): Promise<{
		bundle: string
		accessibility: boolean
		screenCapture: boolean
		olderHelper?: true
	}>
	icon(bundle: string): Promise<NativeImage>
	open(url: string): Promise<void>
	reveal(path: string): void
}

const PRIVACY = 'x-apple.systempreferences:com.apple.preference.security?Privacy_'
export const SCREEN_RECORDING_SETTINGS = `${PRIVACY}ScreenCapture`
export const ACCESSIBILITY_SETTINGS = `${PRIVACY}Accessibility`

/** Refuse a moved, replaced or symlinked app, including after a helper rebuild. */
function identity(path: string): string | undefined {
	if (!isAbsolute(path) || basename(path) !== 'Namzu Computer Use.app') return
	const info = lstatSync(path, { throwIfNoEntry: false })
	if (info?.isDirectory()) return `${info.dev}:${info.ino}`
}

/** Only main knows the prepared file. The renderer asks for an action, never a path or URL. */
export class MacHelperSetup {
	private checking?: Promise<MacHelperStatus>
	private prepared?: { file: string; id: string; icon?: NativeImage }

	constructor(private readonly host: HelperHost) {}

	permissions(): Promise<MacHelperStatus> {
		// First run, chat and Settings can all regain focus together.
		this.checking ??= this.check().finally(() => {
			this.checking = undefined
		})
		return this.checking
	}

	private async check(): Promise<MacHelperStatus> {
		const system = process.getSystemVersion?.() ?? ''
		// The app opens on an older macOS than its helper does (`LSMinimumSystemVersion` of both).
		if (Number.parseInt(system) < 14) return { status: 'unavailable', reason: 'system' }
		try {
			const { bundle, accessibility, screenCapture, olderHelper } = await this.host.read()
			const id = identity(bundle)
			if (!id) throw new Error('Helper was moved.')
			// Electron needs a nonempty image at the instant the native drag begins.
			// Finder remains available even if macOS cannot supply an icon.
			const icon =
				this.prepared?.id === id && this.prepared.file === bundle && this.prepared.icon
					? this.prepared.icon
					: await this.host.icon(bundle).catch(() => undefined)
			this.prepared = { file: bundle, id, icon }
			const name = macAccessibilityName(system)
			return {
				status: 'ready',
				accessibility,
				screenCapture,
				...(name === 'Accessibility' ? {} : { accessibilityName: name }),
				...(olderHelper ? { olderHelper } : {}),
			}
		} catch (error) {
			this.prepared = undefined
			const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
			return {
				status: 'unavailable',
				reason: code === 'no_compiler' ? 'compiler' : code === 'disabled' ? 'disabled' : 'failed',
			}
		}
	}

	async act(
		action: unknown,
		drag: (item: { file: string; icon: NativeImage }) => void,
	): Promise<void> {
		if (action === 'accessibility' || action === 'screenCapture') {
			const pane = action === 'accessibility' ? ACCESSIBILITY_SETTINGS : SCREEN_RECORDING_SETTINGS
			try {
				await this.host.open(pane)
			} catch {
				throw new ExpectedHostAnswer('Open Privacy & Security in System Settings.')
			}
			return
		}
		if (action !== 'drag' && action !== 'reveal')
			throw new ExpectedHostAnswer('Unknown helper action.')
		const target = this.prepared
		if (!target || identity(target.file) !== target.id)
			throw new ExpectedHostAnswer('Check Namzu Computer Use again before continuing.')
		if (action === 'reveal') {
			this.host.reveal(target.file)
			return
		}
		if (!target.icon || target.icon.isEmpty())
			throw new ExpectedHostAnswer('Choose Show in Finder and drag Namzu Computer Use from there.')
		drag({ file: target.file, icon: target.icon })
	}
}
