import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
	TRAFFIC_LIGHT_POSITION,
	WINDOW_CAPTION_FILL,
	WINDOW_CHROME_HEIGHT,
	dimHex,
	drawsMenuButton,
	resolveWindowAppearance,
	savedAppearanceSetting,
	scrimStrength,
	windowAppearanceSetting,
	windowCaptionColors,
	windowChrome,
	windowChromeOptions,
} from './window-chrome.js'

describe('native window chrome', () => {
	it('draws the window buttons in the fill of the top bar, one band with the header, in both themes', () => {
		const css = readFileSync(new URL('../renderer/theme.css', import.meta.url), 'utf8')
		const fill = (block: RegExp) => css.match(block)?.[1]?.toLowerCase()
		// The top bar is drawn on the workspace (`.workspace` paints `--background`), and the buttons must
		// match that fill in each theme.
		const style = readFileSync(new URL('../renderer/style.css', import.meta.url), 'utf8')
		expect(style).toMatch(/\.workspace \{[^}]*background:\s*var\(--background\)/)
		expect(fill(/:root \{[\s\S]*?--background:\s*(#[0-9a-f]{6})/i)).toBe(WINDOW_CAPTION_FILL.light)
		expect(fill(/\.dark \{[\s\S]*?--background:\s*(#[0-9a-f]{6})/i)).toBe(WINDOW_CAPTION_FILL.dark)
		expect(windowCaptionColors('dark').color).toBe(WINDOW_CAPTION_FILL.dark)
		expect(windowCaptionColors('light').color).toBe(WINDOW_CAPTION_FILL.light)
	})

	it('keeps native system controls instead of removing the operating system frame', () => {
		for (const platform of ['win32', 'linux', 'darwin']) {
			const options = windowChromeOptions(platform)
			expect(options.frame).toBeUndefined()
			expect(options.titleBarStyle).toBe('hidden')
			expect(options.titleBarOverlay).toMatchObject({ height: 36 })
		}
	})
	it('rejects arbitrary appearance values at the main-process boundary', () => {
		for (const value of [undefined, null, {}, 'system', '#fff', '<script>'])
			expect(() => windowCaptionColors(value)).toThrow('Unknown window appearance')
	})
	it('makes the window buttons as high as the header band, so they end the same band', () => {
		const css = readFileSync(new URL('../renderer/theme.css', import.meta.url), 'utf8')
		const band = Number(/--frame-header-height:\s*(\d+)px/.exec(css)?.[1])
		expect(WINDOW_CHROME_HEIGHT).toBe(band)
		expect(WINDOW_CHROME_HEIGHT).toBe(36)
		for (const platform of ['win32', 'linux', 'darwin'])
			expect(windowChromeOptions(platform).titleBarOverlay).toMatchObject({ height: 36 })
		expect(windowCaptionColors('light').height).toBe(36)
		expect(windowChrome('linux').height).toBe(36)
	})
	it('centres the macOS traffic lights in the band', () => {
		expect(TRAFFIC_LIGHT_POSITION).toEqual({ x: 18, y: 11 })
		expect(windowChromeOptions('win32').trafficLightPosition).toBeUndefined()
	})
	it('draws the header menu button everywhere but on macOS, which keeps the system menu bar', () => {
		expect(drawsMenuButton('win32')).toBe(true)
		expect(drawsMenuButton('linux')).toBe(true)
		expect(drawsMenuButton('freebsd')).toBe(true)
		expect(drawsMenuButton('darwin')).toBe(false)
	})
})

describe('window buttons under a scrim', () => {
	it('dims the fill and the symbols by the scrim strength, and restores them at 0', () => {
		expect(dimHex('#ffffff', 0.5)).toBe('#808080')
		expect(dimHex('#121212', 0)).toBe('#121212')
		const clear = windowCaptionColors('dark')
		const dimmed = windowCaptionColors('dark', 0.78)
		expect(dimmed.color).not.toBe(clear.color)
		expect(dimmed.symbolColor).toBe('#2f2f2f')
		expect(windowCaptionColors('dark', 0)).toEqual(clear)
		expect(windowCaptionColors('light', 0.5).height).toBe(WINDOW_CHROME_HEIGHT)
	})

	it('reads a scrim strength only as a number from 0 to 1', () => {
		expect(scrimStrength(0.4)).toBe(0.4)
		expect(scrimStrength(3)).toBe(1)
		expect(scrimStrength(-1)).toBe(0)
		expect(scrimStrength('x')).toBe(0)
		expect(scrimStrength(Number.NaN)).toBe(0)
	})
})

describe('the Appearance setting reaches the main process as written', () => {
	it('accepts system, light and dark and nothing else', () => {
		for (const value of ['system', 'light', 'dark'] as const)
			expect(windowAppearanceSetting(value)).toBe(value)
		for (const value of ['auto', '', null, undefined, 3])
			expect(() => windowAppearanceSetting(value)).toThrow('Unknown window appearance')
	})
	it('reads the saved one as the page does, dark with none or an unknown one', () => {
		for (const value of ['system', 'light', 'dark'] as const)
			expect(savedAppearanceSetting(value)).toBe(value)
		for (const value of ['auto', '', undefined]) expect(savedAppearanceSetting(value)).toBe('dark')
	})
	it('follows the device while System is chosen, so a Windows change repaints the title bar', () => {
		expect(resolveWindowAppearance('system', true)).toBe('dark')
		expect(resolveWindowAppearance('system', false)).toBe('light')
	})
	it('keeps a chosen colour whatever the device says', () => {
		expect(resolveWindowAppearance('light', true)).toBe('light')
		expect(resolveWindowAppearance('dark', false)).toBe('dark')
	})
	it('hands System to the native theme instead of the colour it resolved to', () => {
		const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
		expect(source).toContain('nativeTheme.themeSource = setting')
		expect(source).toContain("nativeTheme.on('updated', () => applyHeardAppearance())")
	})
})
