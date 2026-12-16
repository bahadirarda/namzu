import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { ipcMain, screen } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setBrandForTest } from './brand.js'
import { createGlowSurface } from './computer-glow-window.js'
import {
	PILL_APPROVAL_HEIGHT,
	PILL_COLLAPSED_HEIGHT,
	PILL_WIDTH,
	brandPillView,
	pillPage,
} from './working-pill-page.js'
import { createPillSurface, pillHeight, pillPlacement } from './working-pill-window.js'
import type { PillView } from './working-pill.js'

vi.mock('electron', () => {
	const area = { x: 0, y: 0, width: 1280, height: 720 }
	return {
		get BrowserWindow() {
			return PendingWindow
		},
		ipcMain: new EventEmitter(),
		screen: Object.assign(new EventEmitter(), {
			getCursorScreenPoint: () => ({ x: 0, y: 0 }),
			getDisplayNearestPoint: () => ({ workArea: area }),
			getAllDisplays: () => [{ bounds: area }],
		}),
	}
})

/** Electron can finish navigation, or reject it, after the window has already closed. */
class PendingWindow extends EventEmitter {
	static latest: PendingWindow
	constructor() {
		super()
		PendingWindow.latest = this
	}
	private resolve!: () => void
	private reject!: (error: Error) => void
	private load = new Promise<void>((yes, no) => {
		this.resolve = yes
		this.reject = no
	})
	loadURL = () => this.load
	succeed() {
		this.resolve()
		return this.load
	}
	fail() {
		this.reject(new Error('ERR_FAILED loading data:text/html,private'))
		return this.load.catch(() => undefined)
	}
	setAlwaysOnTop = vi.fn()
	setVisibleOnAllWorkspaces = vi.fn()
	setIgnoreMouseEvents = vi.fn()
	setContentProtection = vi.fn()
	setBounds = vi.fn()
	isFocusable = () => false
	isVisible = () => this.showInactive.mock.calls.length > 0
	isDestroyed = () => this.destroy.mock.calls.length > 0
	showInactive = vi.fn()
	destroy = vi.fn(() => this.emit('closed'))
	webContents = {
		setWindowOpenHandler: vi.fn(),
		on: vi.fn(),
		send: vi.fn(),
		executeJavaScript: vi.fn(async (_script: string) => {}),
	}
}

describe('computer use windows loading during a run', () => {
	const active = { sessionId: 's1', app: 'Notes', step: 'Typing' }
	const waiting = { ...active, waiting: true }
	afterEach(() => {
		vi.useRealTimers()
		ipcMain.removeAllListeners()
		screen.removeAllListeners()
	})

	it('sends only the latest pending view, then each live change once', async () => {
		const pill = createPillSurface(vi.fn())
		const window = PendingWindow.latest
		pill.show(active)
		pill.show(waiting)
		expect(window.webContents.send).not.toHaveBeenCalled()
		await window.succeed()
		expect(window.webContents.send.mock.calls).toEqual([
			['pill:flags', expect.any(Object)],
			['pill:view', waiting],
		])
		pill.show(active)
		await Promise.resolve()
		expect(window.webContents.send.mock.calls.filter(([name]) => name === 'pill:view')).toEqual([
			['pill:view', waiting],
			['pill:view', active],
		])
		expect(window.showInactive).toHaveBeenCalledTimes(1)
		pill.destroy()
	})

	it.each(['succeed', 'fail'] as const)('ignores a late load after teardown (%s)', async (end) => {
		const record = vi.fn()
		const pill = createPillSurface(vi.fn(), { record })
		const window = PendingWindow.latest
		pill.show(active)
		pill.show(waiting)
		expect(ipcMain.listenerCount('pill:action')).toBe(1)
		pill.destroy()
		pill.destroy()
		await window[end]()
		expect(ipcMain.listenerCount('pill:action')).toBe(0)
		expect(window.destroy).toHaveBeenCalledTimes(1)
		expect(window.webContents.send).not.toHaveBeenCalled()
		expect(window.showInactive).not.toHaveBeenCalled()
		expect(record).not.toHaveBeenCalled()
	})

	it('releases the failed pill and reports no page contents', async () => {
		const record = vi.fn()
		const pill = createPillSurface(vi.fn(), { record })
		const window = PendingWindow.latest
		pill.show(active)
		await window.fail()
		pill.show(waiting)
		expect(window.destroy).toHaveBeenCalledOnce()
		expect(window.setBounds).toHaveBeenCalledOnce()
		expect(ipcMain.listenerCount('pill:action')).toBe(0)
		expect(record.mock.calls).toEqual([['renderer_load_failed', { operation: 'workingPill' }]])
	})

	it('drops unfinished glow windows on display changes and shutdown', async () => {
		vi.useFakeTimers()
		const record = vi.fn()
		const glow = createGlowSurface({ record })
		glow.on(false)
		const first = PendingWindow.latest
		screen.emit('display-added')
		const next = PendingWindow.latest
		await first.fail()
		glow.off()
		await next.succeed()
		for (const window of [first, next]) {
			expect(window.destroy).toHaveBeenCalledOnce()
			expect(window.showInactive).not.toHaveBeenCalled()
			expect(window.webContents.executeJavaScript).not.toHaveBeenCalled()
		}
		expect(screen.listenerCount('display-added')).toBe(0)
		expect(record).not.toHaveBeenCalled()
	})

	it('starts the glow with the latest state and still lets a visible glow fade out', async () => {
		vi.useFakeTimers()
		const glow = createGlowSurface()
		glow.on(false)
		glow.on(true)
		const window = PendingWindow.latest
		await window.succeed()
		expect(window.webContents.executeJavaScript.mock.calls).toEqual([['__glow.on(true)']])
		glow.off()
		expect(window.webContents.executeJavaScript).toHaveBeenLastCalledWith('__glow.off()')
		expect(window.destroy).not.toHaveBeenCalled()
		vi.runAllTimers()
		expect(window.destroy).toHaveBeenCalledOnce()
	})
})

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

	function pageFixture() {
		const clicks = new Map<string, () => void>()
		const measure = vi.fn(() => ({ width: 184 }))
		const animate = vi.fn((_id: string, _frames: Record<string, string[]>) => ({ cancel: vi.fn() }))
		const create = (id: string) => ({
			textContent: '',
			hidden: false,
			addEventListener: (_type: string, fn: () => void) => clicks.set(id, fn),
			getBoundingClientRect: measure,
			animate: (frames: Record<string, string[]>) => animate(id, frames),
		})
		const elements = new Map<string, ReturnType<typeof create>>()
		const element = (id: string) => {
			const el = elements.get(id) ?? create(id)
			elements.set(id, el)
			return el
		}
		const preference = { matches: false, addEventListener: vi.fn() }
		const reduceMotion = () => {
			preference.matches = true
			preference.addEventListener.mock.calls[0]?.[1]()
		}
		const dataset: Record<string, string> = {}
		const act = vi.fn()
		let draw!: (view: PillView) => void
		const script = pillPage().split('<script>')[1]?.split('</script>')[0]
		if (!script) throw new Error('Missing indicator script')
		runInNewContext(script, {
			document: { getElementById: element, documentElement: { dataset } },
			window: {
				matchMedia: (query: string) => {
					expect(query).toBe('(prefers-reduced-motion: reduce)')
					return preference
				},
				pill: {
					act,
					onFlags: () => {},
					onView: (listener: typeof draw) => {
						draw = listener
					},
				},
			},
		})
		return { draw, dataset, element, clicks, act, animate, measure, reduceMotion }
	}

	it('resizes from the visible width and only reveals labels that changed', () => {
		const { draw, animate, measure } = pageFixture()
		draw(active)
		expect(animate.mock.calls.map(([id]) => id)).toEqual(['pill', 'status'])
		const entrance = animate.mock.results[0]?.value
		draw(active)
		expect(animate).toHaveBeenCalledTimes(2)
		expect(entrance.cancel).not.toHaveBeenCalled()

		// A new step arrives while the first width change is still in flight.
		measure.mockReturnValueOnce({ width: 178 }).mockReturnValueOnce({ width: 211 })
		draw({ ...active, waiting: true })
		expect(entrance.cancel).toHaveBeenCalledOnce()
		expect(animate).toHaveBeenNthCalledWith(3, 'pill', { width: ['178px', '211px'] })
		expect(animate.mock.calls[3]?.[0]).toBe('step')
		animate.mockClear()
		draw(approval)
		expect(animate.mock.calls.map(([id]) => id)).toEqual(['step'])
	})

	it('settles immediately on reduced motion and keeps the controls live', () => {
		const { draw, element, animate, measure, reduceMotion, clicks, act } = pageFixture()
		draw(active)
		reduceMotion()
		for (const animation of animate.mock.results)
			expect(animation.value.cancel).toHaveBeenCalledOnce()
		animate.mockClear()
		measure.mockClear()
		draw({ ...active, waiting: true })
		expect(element('step').textContent).toBe('Thinking')
		draw(approval)
		clicks.get('deny')?.()
		expect(act).toHaveBeenCalledWith({ type: 'answer', requestId: 'r', choice: 'deny' })
		draw(active)
		expect(element('step').textContent).toBe('Typing')
		expect(animate).not.toHaveBeenCalled()
		expect(measure).not.toHaveBeenCalled()
	})

	it('renders status as plain text and sends clicks for the current task and question', () => {
		const { draw, dataset, element, clicks, act } = pageFixture()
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
