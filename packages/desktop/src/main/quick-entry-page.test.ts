import { expect, it } from 'vitest'
import { quickEntryPage, quickEntryUrl } from './quick-entry-page.js'

it('is one box to type in, submitted by Enter and closed by Escape, with no outside address', () => {
	const page = quickEntryPage()
	expect(page).toContain('<textarea id="line" rows="1"')
	expect(page).toContain("event.key==='Escape'")
	// Shift+Enter is a new line, so only a bare Enter sends.
	expect(page).toContain("event.key==='Enter'&&!event.isComposing&&!event.shiftKey")
	expect(page).toContain('window.quickEntry.submit')
	expect(page).not.toMatch(/https?:\/\//)
	expect(decodeURIComponent(quickEntryUrl().split(',')[1] ?? '')).toBe(page)
})

it('wears the look the main window has: dark by default, light when the window is light', () => {
	expect(quickEntryPage()).toContain('color-scheme:dark;--bg:#181818')
	expect(quickEntryPage({ appearance: 'light' })).toContain('color-scheme:light;--bg:#ffffff')
	expect(quickEntryPage()).not.toContain('prefers-color-scheme')
})

it('uses the app font, with the embedded face when one is given', () => {
	expect(quickEntryPage()).toContain('"Geist"')
	expect(quickEntryPage({ fontData: 'data:font/woff2;base64,AAAA' })).toContain(
		'src:url("data:font/woff2;base64,AAAA")',
	)
})

it('says the brand name in its title and its hint, and Namzu without a brand', async () => {
	const { setBrandForTest } = await import('./brand.js')
	expect(quickEntryPage()).toContain('placeholder="Ask Namzu something, then press Enter"')
	setBrandForTest({
		productName: 'DT Harness',
		shortName: 'DT Harness',
		agentName: 'DT Harness',
		tenant: 'DT Harness',
		trust: 'unverified',
		source: 'local',
	} as never)
	try {
		const page = quickEntryPage()
		expect(page).toContain('<title>DT Harness Quick Entry</title>')
		expect(page).toContain('placeholder="Ask DT Harness something, then press Enter"')
		expect(page).not.toContain('Namzu')
	} finally {
		setBrandForTest(null)
	}
})
