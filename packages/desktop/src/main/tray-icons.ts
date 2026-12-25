import { MAC_TRAY_TEMPLATE, TRAY_ICON_PNG } from './tray-icon-data.js'

export type TrayTheme = 'dark' | 'light'

/** One picture of the mark for a screen scale. */
export interface TrayRepresentation {
	scaleFactor: number
	/** Pixels on each side. */
	size: number
	png: Buffer
}

/**
 * The pictures Namzu's own tray mark is drawn from, one per screen scale the platform uses: Windows
 * draws the mark at 16 points, macOS tints an 18-point template and Linux uses a 24-point tile.
 * The theme picks the tile that reads against the system's bar. Namzu's mark
 * carries nothing an extension adds: no dot and no extension rows.
 */
export function trayRepresentations(platform: string, theme: TrayTheme): TrayRepresentation[] {
	if (platform === 'darwin')
		return MAC_TRAY_TEMPLATE.map((data, i) => ({
			scaleFactor: i + 1,
			size: 18 * (i + 1),
			png: Buffer.from(data, 'base64'),
		}))
	const sizes: [number, number][] =
		platform === 'win32'
			? [
					[1, 16],
					[1.25, 20],
					[1.5, 24],
					[2, 32],
				]
			: [
					[1, 24],
					[2, 48],
				]
	const set = TRAY_ICON_PNG[theme]
	return sizes.map(([scaleFactor, size]) => ({
		scaleFactor,
		size,
		png: Buffer.from(set[size] ?? '', 'base64'),
	}))
}

export function trayTheme(shouldUseDarkColors: boolean): TrayTheme {
	return shouldUseDarkColors ? 'dark' : 'light'
}
