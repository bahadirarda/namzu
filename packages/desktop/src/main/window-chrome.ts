import type { BrowserWindowConstructorOptions, TitleBarOverlayOptions } from 'electron'
import type { WindowAppearance, WindowAppearanceSetting, WindowChrome } from '../shared/protocol.js'

// The window's own buttons end the header band, so they are as high as the band (`--frame-header-height`
// in theme.css; a test keeps the two equal).
export const WINDOW_CHROME_HEIGHT = 36

// The macOS buttons are 14 high, as the window itself reports them on macOS 26, and sit centred in the
// band.
const TRAFFIC_LIGHT_HEIGHT = 14
export const TRAFFIC_LIGHT_POSITION = {
	// The sidebar's own left column: the word and the rows' icons start at x 18 too.
	x: 18,
	y: (WINDOW_CHROME_HEIGHT - TRAFFIC_LIGHT_HEIGHT) / 2,
} as const

/**
 * Whether the header draws its own menu button. macOS keeps the system menu bar as the menu; the
 * other platforms have no menu bar, so the button stands in for it.
 */
export function drawsMenuButton(platform: string): boolean {
	return platform !== 'darwin'
}

// The window's own buttons sit at the right end of the top bar, which is drawn on the workspace surface
// (`--background` in theme.css), so they are drawn in that fill and the strip leaves no seam; a test keeps
// these in step with it.
export const WINDOW_CAPTION_FILL = { dark: '#181818', light: '#ffffff' } as const

export function windowChrome(platform: string): WindowChrome {
	return {
		platform:
			platform === 'darwin' || platform === 'win32' || platform === 'linux' ? platform : 'other',
		height: WINDOW_CHROME_HEIGHT,
	}
}

/** `hex` (#rrggbb) with black laid over it at `alpha`: what a black scrim of that strength shows. */
export function dimHex(hex: string, alpha: number): string {
	const a = Math.min(1, Math.max(0, alpha))
	const channel = (at: number) =>
		Math.round(Number.parseInt(hex.slice(at, at + 2), 16) * (1 - a))
			.toString(16)
			.padStart(2, '0')
	return `#${channel(1)}${channel(3)}${channel(5)}`
}

/** The strength of a scrim as the renderer reports it: a number from 0 (none) to 1, else none. */
export function scrimStrength(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

/**
 * The colours of the window's own buttons. Under a scrim (a dialog or the picture viewer dims the page)
 * the buttons are drawn by the system above the page, so they are dimmed here by the scrim's strength
 * or they would stay bright while everything else darkens.
 */
export function windowCaptionColors(appearance: unknown, scrim = 0): TitleBarOverlayOptions {
	if (appearance !== 'light' && appearance !== 'dark') throw new Error('Unknown window appearance.')
	const alpha = scrimStrength(scrim)
	const symbol = appearance === 'dark' ? '#d4d4d4' : '#262626'
	return {
		color:
			alpha > 0 ? dimHex(WINDOW_CAPTION_FILL[appearance], alpha) : WINDOW_CAPTION_FILL[appearance],
		symbolColor: alpha > 0 ? dimHex(symbol, alpha) : symbol,
		height: WINDOW_CHROME_HEIGHT,
	}
}

export function windowChromeOptions(
	platform: string,
	appearance: WindowAppearance = 'dark',
): BrowserWindowConstructorOptions {
	return {
		titleBarStyle: 'hidden',
		titleBarOverlay: windowCaptionColors(appearance),
		...(platform === 'darwin' ? { trafficLightPosition: TRAFFIC_LIGHT_POSITION } : {}),
	}
}

/**
 * The Appearance setting the window was told about. `system` hands the choice to the device, so the app
 * follows a light or dark change at once; a colour pins it.
 */
export function windowAppearanceSetting(value: unknown): WindowAppearanceSetting {
	if (value !== 'light' && value !== 'dark' && value !== 'system')
		throw new Error('Unknown window appearance.')
	return value
}

/** The Appearance setting as the page saved it; the page is dark with none or an unknown one. */
export function savedAppearanceSetting(saved: string | undefined): WindowAppearanceSetting {
	return saved === 'light' || saved === 'system' ? saved : 'dark'
}

/** The colour the setting shows right now: the device's own when it is `system`. */
export function resolveWindowAppearance(
	setting: WindowAppearanceSetting,
	deviceIsDark: boolean,
): WindowAppearance {
	if (setting === 'system') return deviceIsDark ? 'dark' : 'light'
	return setting
}
