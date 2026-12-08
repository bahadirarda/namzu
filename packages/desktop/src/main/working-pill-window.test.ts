import { afterEach, describe, expect, it } from 'vitest'
import { setBrandForTest } from './brand.js'
import { PILL_COLLAPSED_HEIGHT, PILL_WIDTH, brandPillView, pillPage } from './working-pill-page.js'

describe('the working pill page', () => {
	it('draws text with textContent and never as markup', () => {
		const page = pillPage()
		expect(page).not.toContain('innerHTML')
		expect(page).toContain("textContent='Namzu is using '+v.app")
	})

	it('allows no network and no remote script', () => {
		const page = pillPage()
		expect(page).toContain("default-src 'none'")
		expect(page).not.toMatch(/https?:\/\//)
	})

	it('has a Stop button and three answers, named for a screen reader', () => {
		const page = pillPage()
		expect(page).toContain('aria-label="Stop Namzu"')
		for (const id of ['allow', 'once', 'deny']) expect(page).toContain(`id="${id}"`)
		expect(PILL_WIDTH).toBeGreaterThan(300)
		expect(PILL_COLLAPSED_HEIGHT).toBeLessThan(80)
	})
})

describe('the working pill in a brand', () => {
	const brand = {
		productName: 'DT Harness',
		shortName: 'DT Harness',
		agentName: 'DT Harness',
		tenant: 'DT Harness',
		trust: 'unverified',
		source: 'local',
	} as never
	afterEach(() => setBrandForTest(null))

	it('says the brand in its title, its Stop label and its status line', () => {
		setBrandForTest(brand)
		const page = pillPage()
		expect(page).toContain('<title>DT Harness working</title>')
		expect(page).toContain('aria-label="Stop DT Harness"')
		expect(page).toContain("textContent='DT Harness is using '+v.app")
		expect(page).not.toContain('Namzu')
	})

	it('cannot be broken out of by a name with quotes or markup', () => {
		const page = pillPage(`A'B</script><b>"x"`)
		expect(page).not.toContain('</script><b>')
		expect(page).toContain("textContent='A\\'B\\u003c/script>")
	})

	it('brands the question, its detail and its warning, and leaves the step and the application', () => {
		setBrandForTest(brand)
		const view = brandPillView({
			sessionId: 's',
			app: 'Namzu Notes',
			step: 'Namzu typed a line',
			approval: {
				requestId: 'r',
				title: 'Allow Namzu to use Notepad in this conversation?',
				detail: 'Namzu will press Save',
				warning: 'Namzu closes the window',
				choices: ['allow', 'deny'],
			},
		})
		expect(view.approval?.title).toBe('Allow DT Harness to use Notepad in this conversation?')
		expect(view.approval?.detail).toBe('DT Harness will press Save')
		expect(view.approval?.warning).toBe('DT Harness closes the window')
		expect(view.app).toBe('Namzu Notes')
		expect(view.step).toBe('Namzu typed a line')
	})

	it('changes nothing without a brand', () => {
		const view = { sessionId: 's', app: 'x', step: 'y' }
		expect(brandPillView(view)).toBe(view)
	})
})
