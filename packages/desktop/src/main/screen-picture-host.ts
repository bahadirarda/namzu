/** The parts of {@link ScreenPicture} that come from Electron and from the helpers that read windows. */

import { createMacScreenAreaReader, createNativeScreenAreaReader } from '@namzu/computer-use'
import {
	BrowserWindow,
	desktopCapturer,
	nativeImage,
	screen,
	shell,
	systemPreferences,
} from 'electron'
import { selectOnScreen } from './capture-overlay.js'
import { SCREEN_RECORDING_SETTINGS } from './mac-helper-setup.js'
import { helperPath } from './recording/sources.js'
import {
	type Concealment,
	type ScreenAreaReader,
	ScreenPicture,
	intersection,
} from './screen-picture.js'

/** Long enough for the screen to be drawn again without a window that was just put away. */
const REDRAW_MS = 200

export interface ScreenPictureHost {
	denied(): Promise<readonly string[]>
	own(): readonly string[]
	/** Runs before the sheet goes up: what is in its way steps aside. False: it is not wanted now. */
	beforeSelect(): boolean
	preload: string
	/** Windows written down for a trial, in place of the ones on the screen. */
	scripted(): string | undefined
	onError(error: unknown): void
}

function areaReader(
	builtOnly: boolean,
	scripted: () => string | undefined,
): ScreenAreaReader | undefined {
	if (scripted()) return { read: async () => JSON.parse(scripted() ?? '[]'), close: async () => {} }
	if (process.platform === 'darwin') return createMacScreenAreaReader({ builtOnly })
	const executable = process.platform === 'win32' ? helperPath() : undefined
	return executable ? createNativeScreenAreaReader({ executable }) : undefined
}

/** Every window of this app is made unseen; nothing is closed, moved or brought forward. */
function conceal(): Concealment {
	const unseen = BrowserWindow.getAllWindows()
		.filter((window) => !window.isDestroyed() && window.isVisible())
		.map((window) => ({ window, opacity: window.getOpacity() }))
	for (const { window } of unseen) window.setOpacity(0)
	const known = new Set(unseen.map(({ window }) => window))
	return {
		intact: () =>
			BrowserWindow.getAllWindows().every(
				(window) =>
					window.isDestroyed() ||
					!window.isVisible() ||
					known.has(window) ||
					window.getOpacity() === 0,
			),
		restore: () => {
			for (const { window, opacity } of unseen)
				if (!window.isDestroyed()) window.setOpacity(opacity)
		},
	}
}

export function createScreenPicture(host: ScreenPictureHost): ScreenPicture {
	return new ScreenPicture({
		reader: (builtOnly) => areaReader(builtOnly, () => host.scripted()),
		denied: () => host.denied(),
		own: () => host.own(),
		displays: () => screen.getAllDisplays().map(({ id, bounds }) => ({ id, bounds })),
		toDip: (bounds) => {
			// Each display of a Windows computer can have its own scale: the part on each is converted
			// with that display's.
			if (process.platform === 'win32')
				return screen.getAllDisplays().flatMap((display) => {
					const part = intersection(bounds, screen.dipToScreenRect(null, display.bounds))
					return part ? [screen.screenToDipRect(null, part)] : []
				})
			// The Mac helper counts in the primary display's pixels.
			const scale = screen.getPrimaryDisplay().scaleFactor || 1
			return [
				{
					x: bounds.x / scale,
					y: bounds.y / scale,
					width: bounds.width / scale,
					height: bounds.height / scale,
				},
			]
		},
		permitted: () =>
			process.platform !== 'darwin' ||
			systemPreferences.getMediaAccessStatus('screen') === 'granted',
		grab: async (display) => {
			const found = screen.getAllDisplays().find((one) => one.id === display.id)
			// The rectangle to cut was measured on this display as it was.
			if (!found || JSON.stringify(found.bounds) !== JSON.stringify(display.bounds))
				return undefined
			const scale = found.scaleFactor
			const sources = await desktopCapturer.getSources({
				types: ['screen'],
				thumbnailSize: {
					width: Math.round(display.bounds.width * scale),
					height: Math.round(display.bounds.height * scale),
				},
			})
			const named = sources.find((source) => source.display_id === String(display.id))
			// A system that names no display has one picture to give where there is one display.
			const only = sources.length === 1 && !sources[0]?.display_id ? sources[0] : undefined
			return (named ?? (screen.getAllDisplays().length === 1 ? only : undefined))?.thumbnail
		},
		conceal,
		settle: () => new Promise((resolve) => setTimeout(resolve, REDRAW_MS)),
		select: async (displays, windows, known) => {
			if (!host.beforeSelect()) return 'left'
			return selectOnScreen({
				displays,
				windows,
				known,
				preload: host.preload,
				onError: host.onError,
			})
		},
		fromBitmap: (bitmap, size) => nativeImage.createFromBitmap(bitmap, size),
		now: () => new Date(),
	})
}

/** Puts the app in the system's list of those that may read the screen, and opens that list. */
export async function askForScreenRecording(): Promise<void> {
	await desktopCapturer
		.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
		.catch(() => [])
	await shell.openExternal(SCREEN_RECORDING_SETTINGS)
}
