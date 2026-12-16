import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setBrandForTest } from './brand.js'
import {
	PILL_APPROVAL_HEIGHT,
	PILL_COLLAPSED_HEIGHT,
	PILL_WIDTH,
	brandPillView,
	pillPage,
} from './working-pill-page.js'
import { pillHeight, pillPlacement } from './working-pill-window.js'
import type { PillView } from './working-pill.js'

vi.mock('electron', () => ({ BrowserWindow: class {}, ipcMain: {}, screen: {} }))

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
		expect(PILL_COLLAPSED_HEIGHT).toBeLessThanOrEqual(104)
		expect(page).toContain('class="mark"')
		expect(page).toContain('aria-live="polite"')
	})
})

describe('the floating work indicator', () => {
	const active = { sessionId: 's1', app: 'Notes', step: 'Typing' }
	const approval: PillView = {
		...active,
		step: 'Waiting for you',
		approval: { requestId: 'r', title: 'Use Notes?', choices: ['allow', 'once', 'deny'] },
	}

	it('keeps the same top centre and bounds the approval panel to the work area', () => {
		const display = { workArea: { x: -1200, y: 28, width: 1200, height: 850 } }
		const working = pillPlacement(display, pillHeight(active))
		expect(working.x + working.width / 2).toBe(-600)
		expect(working.y).toBe(38)
		expect(pillPlacement(display, pillHeight({ ...active, waiting: true }))).toEqual(working)
		expect(pillPlacement(display, pillHeight(approval))).toEqual({
			...working,
			height: PILL_APPROVAL_HEIGHT,
		})
		const small = { workArea: { x: 12, y: 10, width: 300, height: 220 } }
		expect(pillPlacement(small, pillHeight(approval))).toEqual(small.workArea)
	})

	it('renders status as plain text and sends clicks for the current task and question', () => {
		const elements = new Map<
			string,
			{
				textContent?: string
				hidden?: boolean
				addEventListener: (type: string, fn: () => void) => void
			}
		>()
		const clicks = new Map<string, () => void>()
		const element = (id: string) => {
			let el = elements.get(id)
			if (!el) {
				el = { addEventListener: (_type, fn) => clicks.set(id, fn) }
				elements.set(id, el)
			}
			return el
		}
		const dataset: Record<string, string> = {}
		const act = vi.fn()
		let draw!: (view: PillView) => void
		const script = pillPage().split('<script>')[1]?.split('</script>')[0]
		if (!script) throw new Error('Missing indicator script')
		runInNewContext(script, {
			document: { getElementById: element, documentElement: { dataset } },
			window: {
				pill: {
					act,
					onFlags: () => {},
					onView: (listener: typeof draw) => {
						draw = listener
					},
				},
			},
		})
		draw({ ...active, app: '<b>Notes</b>' })
		expect(dataset.state).toBe('working')
		expect(element('app').textContent).toBe('<b>Notes</b>')
		expect(element('step').textContent).toBe('Typing')
		draw({ ...active, waiting: true })
		expect(dataset.state).toBe('waiting')
		expect(element('step').textContent).toBe('Thinking')
		draw(approval)
		expect(dataset.state).toBe('approval')
		expect(element('q').textContent).toBe('Use Notes?')
		expect(element('once').hidden).toBe(false)
		clicks.get('once')?.()
		expect(act).toHaveBeenCalledWith({ type: 'answer', requestId: 'r', choice: 'once' })
		draw({ ...active, sessionId: 's2', app: 'your computer' })
		expect(element('app').textContent).toBe('Namzu')
		expect(element('ask').hidden).toBe(true)
		clicks.get('allow')?.()
		clicks.get('stop')?.()
		expect(act).toHaveBeenCalledTimes(2)
		expect(act).toHaveBeenLastCalledWith({ type: 'stop', sessionId: 's2' })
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
