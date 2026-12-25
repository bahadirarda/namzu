import type {
	BrowserWindow,
	DisplayMediaRequestHandlerHandlerRequest as Request,
	Streams,
} from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ControlDisplay } from './control-display.js'
import { ScreenVoiceEvents } from './screen-voice-events.js'

const mac = vi.hoisted(() => ({
	getSources: vi.fn(),
	getDisplayMatching: vi.fn(),
	getPrimaryDisplay: vi.fn(),
	getDisplayNearestPoint: vi.fn(),
	getCursorScreenPoint: vi.fn(),
	getMediaAccessStatus: vi.fn(),
}))
vi.mock('electron', () => ({ screen: mac, desktopCapturer: mac, systemPreferences: mac }))

const page = 'file:///namzu/control-bar.html'
const display = { id: 'screen:987:0', display_id: '42' }
const first = { id: 'screen:42:0', display_id: '13' }
const geometry = {
	id: 42,
	bounds: { x: 1024, y: 0, width: 1920, height: 1080 },
	scaleFactor: 2,
	rotation: 0,
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
	vi.resetAllMocks()
})

function setup() {
	const frame = { url: page }
	const win = {
		webContents: { mainFrame: frame },
		isDestroyed: () => false,
		isFocused: () => true,
		isVisible: () => true,
		getBounds: () => ({ x: 1024, y: 0, width: 460, height: 220 }),
	}
	const allowed = vi.fn(() => true)
	const control = new ControlDisplay(win as unknown as BrowserWindow, page, allowed)
	mac.getCursorScreenPoint.mockReturnValue({ x: 1440, y: 140 })
	mac.getDisplayMatching.mockReturnValue(geometry)
	mac.getDisplayNearestPoint.mockReturnValue({ id: 42 })
	mac.getMediaAccessStatus.mockReturnValue('granted')
	mac.getSources.mockResolvedValue([first, display])
	const request = (extra = {}) =>
		new Promise<Streams | null>((resolve) => {
			control.handle(
				{
					frame,
					videoRequested: true,
					audioRequested: false,
					userGesture: true,
					...extra,
				} as unknown as Request,
				resolve,
			)
		})
	return { control, request, allowed, win }
}

describe('Subscription display selection', () => {
	it('keeps the original video axes from an authorized live pair through the named selection', async () => {
		vi.stubGlobal('process', { ...process, platform: 'darwin' })
		vi.useFakeTimers()
		const { control, request } = setup()
		const size = { width: 1408, height: 914 }
		mac.getDisplayMatching.mockReturnValue({ ...geometry, bounds: { x: 0, y: 0, ...size } })
		mac.getPrimaryDisplay.mockReturnValue({ scaleFactor: 2 })
		expect(control.prepare()).toBe(true)
		await request()
		const measured = control.pictureSize(size)
		if (!measured) throw new Error('missing measured display')
		const result = vi.fn()
		const events = new ScreenVoiceEvents({
			id: 'test',
			result,
			failed: vi.fn(),
			interrupted: vi.fn(),
		})
		events.receive({ type: 'session.created', session: { id: 'test' } })
		const input_video_capture_ntp_ms = Date.now() + 2_208_988_800_000 - 100
		const ready = (command_id: string, command: object) => ({
			command_id,
			op: 'ready',
			input_video_capture_ntp_ms,
			command,
		})
		events.receive(
			{
				type: 'computer.commands',
				batch_seq: 1,
				updates: [
					ready('move', { type: 'computer.move', x: { absolute: 799 }, y: { absolute: 810 } }),
					ready('click', { type: 'computer.click', button: 'left' }),
					{
						op: 'begin',
						command_id: 'label',
						command_type: 'computer.text',
						input_video_capture_ntp_ms,
					},
					ready('label', { type: 'computer.text', text: '{"kind":"target","text":"Vento"}' }),
				],
			},
			{ size: measured, turn: 1 },
		)
		expect(result).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ task: 'Click "Vento".' }),
			'click',
		)
		const point = control.controlPoint(result.mock.calls[0][0].at)
		expect(point).toEqual({ x: 1598, y: 1620 })
		expect(point && control.pointerPoint(point)).toEqual({ x: 799, y: 810 })
		// An ordinary label selection still uses the documented normalized coordinates.
		expect(control.controlPoint({ x: 567, y: 886 })).toEqual({ x: 1596.672, y: 1619.608 })
	})
	it('only accepts measured dimensions proportional to the same selected display', async () => {
		const { control, request } = setup()
		const picture = { width: 1920, height: 1080 }
		expect(control.pictureSize(picture)).toBeUndefined()
		expect(control.prepare()).toBe(true)
		await request()
		expect(control.pictureSize(picture)).toEqual(picture)
		expect(control.pictureSize({ width: 1632, height: 918 })).toEqual({ width: 1632, height: 918 })
		for (const raw of [
			null,
			{},
			{ width: 100, height: 99 },
			{ width: 1920, height: 1080.2 },
			{ width: 3840, height: 2160 },
		])
			expect(control.pictureSize(raw)).toBeUndefined()
		mac.getDisplayMatching.mockReturnValue({ ...geometry, id: 45 })
		expect(control.pictureSize(picture)).toBeUndefined()
	})
	it('maps a reduced frame using each measured axis before applying the primary scale', async () => {
		vi.stubGlobal('process', { ...process, platform: 'darwin' })
		const { control, request } = setup()
		const left = {
			...geometry,
			scaleFactor: 1,
			bounds: { x: -2560, y: -100, width: 2560, height: 1664 },
		}
		mac.getDisplayMatching.mockReturnValue(left)
		mac.getPrimaryDisplay.mockReturnValue({ scaleFactor: 2 })
		expect(control.prepare()).toBe(true)
		await request()
		const at = { x: 567, y: 886, pixel: { x: 799, y: 810, width: 1408, height: 914 } }
		const point = control.controlPoint(at)
		expect(point?.x).toBeCloseTo(-2214.545455, 5)
		expect(point?.y).toBeCloseTo(2749.321663, 5)
		const preview = point && control.pointerPoint(point)
		expect(preview?.x).toBeCloseTo(-1107.272727, 5)
		expect(preview?.y).toBeCloseTo(1374.660832, 5)
		mac.getDisplayMatching.mockReturnValue({ ...left, bounds: { ...left.bounds, height: 1432 } })
		expect(control.controlPoint(at)).toBeUndefined()
	})
	it('maps a live center from a mixed-scale display with a negative origin using primary backing pixels', async () => {
		vi.stubGlobal('process', { ...process, platform: 'darwin' })
		const { control, request } = setup()
		const left = {
			...geometry,
			scaleFactor: 1,
			bounds: { x: -1920, y: -540, width: 1920, height: 1080 },
		}
		mac.getDisplayMatching.mockReturnValue(left)
		mac.getPrimaryDisplay.mockReturnValue({ scaleFactor: 2 })
		expect(control.controlPoint({ x: 500, y: 500 })).toBeUndefined()
		expect(control.prepare()).toBe(true)
		await request()
		expect(control.controlPoint({ x: 500, y: 500 })).toEqual({ x: -1920, y: 0 })
		expect(control.pointerPoint({ x: -1920, y: 0 })).toEqual({ x: -960, y: 0 })
		expect(control.pointerPoint({ x: 0, y: 0 })).toBeUndefined()
		const at = { x: 999, y: 999, pixel: { x: 1919, y: 1079, width: 1920, height: 1080 } }
		expect(control.controlPoint(at)).toEqual({ x: -2, y: 1078 })
		expect(control.pointerPoint({ x: -2, y: 1078 })).toEqual({ x: -1, y: 539 })
		expect(control.controlPoint({ ...at, x: 998 })).toBeUndefined()
		expect(control.controlPoint({ ...at, pixel: { ...at.pixel, x: 1920 } })).toBeUndefined()
		expect(control.controlPoint({ x: 0, y: 0 })).toEqual({ x: -3840, y: -1080 })
		for (const x of [-1, 0.5, 1000, Number.NaN, Number.POSITIVE_INFINITY])
			expect(control.controlPoint({ x, y: 500 })).toBeUndefined()
		mac.getDisplayMatching.mockReturnValue({ ...left, id: 77 })
		expect(control.controlPoint({ x: 500, y: 500 })).toBeUndefined()
		expect(control.pointerPoint({ x: -1920, y: 0 })).toBeUndefined()
	})
	it('uses the clicked display id exactly once, without thumbnails, windows or system audio', async () => {
		const { control, request } = setup()
		expect(await request()).toBeNull()
		expect(control.prepare()).toBe(true)
		expect(mac.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 1440, y: 140 })
		expect(control.canRequest()).toBe(true)
		const capture = request()
		expect(control.canRequest()).toBe(false)
		expect(await request()).toBeNull()
		expect(await capture).toEqual({ video: display })
		expect(control.selected).toBe(true)
		expect(control.prepare()).toBe(false)
		expect(await request()).toBeNull()
		expect(mac.getSources).toHaveBeenCalledExactlyOnceWith({
			types: ['screen'],
			thumbnailSize: { width: 0, height: 0 },
			fetchWindowIcons: false,
		})
		control.clear()
		expect(control.id).toBeUndefined()
		expect(await request()).toBeNull()
	})

	it('tracks shared display continuity without requiring panel focus', async () => {
		const { control, request, win } = setup()
		expect(control.taskContext()).toBeUndefined()
		control.prepare()
		await request()
		const target = control.taskContext()
		expect(target).toBeDefined()
		win.isFocused = () => false
		control.noteMetricsChanged(13, ['bounds'])
		control.noteMetricsChanged(42, ['workArea'])
		expect(control.taskContext()).toBe(target)
		mac.getDisplayMatching.mockReturnValue({ ...geometry, rotation: 90 })
		expect(control.taskContext()).not.toBe(target)
		mac.getDisplayMatching.mockReturnValue(geometry)
		control.noteMetricsChanged(42, ['rotation'])
		expect(control.taskContext()).not.toBe(target)
		mac.getDisplayMatching.mockReturnValue({ ...geometry, id: 13 })
		expect(control.taskContext()).toBeUndefined()
		mac.getDisplayMatching.mockReturnValue(geometry)
		control.clear()
		expect(control.taskContext()).toBeUndefined()
	})

	it('keeps keyboard activation on the bar display when the pointer is elsewhere', async () => {
		const { control, request } = setup()
		mac.getCursorScreenPoint.mockReturnValue({ x: 10, y: 10 })
		mac.getDisplayNearestPoint.mockReturnValue({ id: 13 })
		control.prepare()
		expect(await request()).toEqual({ video: display })
	})

	it.each([
		{ frame: null },
		{ frame: { url: page } },
		{ userGesture: false },
		{ audioRequested: true },
		{ videoRequested: false },
	])('rejects unrelated media requests %j', async (extra) => {
		const { control, request } = setup()
		control.prepare()
		expect(await request(extra)).toBeNull()
		expect(mac.getSources).not.toHaveBeenCalled()
	})

	it('expires a grant even if the bar stays focused', async () => {
		vi.useFakeTimers()
		const { control, request } = setup()
		control.prepare()
		vi.advanceTimersByTime(5001)
		expect(await request()).toBeNull()
		expect(mac.getSources).not.toHaveBeenCalled()
	})

	it.each(['restricted', 'denied'])('respects macOS %s access', async (status) => {
		const { control, request } = setup()
		mac.getMediaAccessStatus.mockReturnValue(status)
		control.prepare()
		expect(await request()).toBeNull()
		expect(mac.getSources).not.toHaveBeenCalled()
	})

	it.each([
		{ sources: [first] },
		{ sources: [{ ...display, display_id: '' }] },
		{ sources: [display, display] },
		{ sources: [{ ...display, id: 'window:56:0' }] },
	])('never substitutes a different display or window for $sources', async ({ sources }) => {
		const { control, request } = setup()
		mac.getSources.mockResolvedValue(sources)
		control.prepare()
		expect(await request()).toBeNull()
		expect(control.selected).toBe(false)
	})

	it.each([
		'permission',
		'system',
		'focus',
		'display',
		'hide',
		'frame',
		'navigation',
		'restart',
		'close',
		'error',
	])('rechecks the grant after enumeration (%s)', async (reason) => {
		const { control, request, allowed, win } = setup()
		control.prepare()
		if (reason === 'error') mac.getSources.mockRejectedValue(new Error('unavailable'))
		const pending = request()
		if (reason === 'permission') allowed.mockReturnValue(false)
		if (reason === 'system') mac.getMediaAccessStatus.mockReturnValue('denied')
		if (reason === 'focus') win.isFocused = () => false
		if (reason === 'display') mac.getDisplayMatching.mockReturnValue({ id: 13 })
		if (reason === 'hide') win.isVisible = () => false
		if (reason === 'close') win.isDestroyed = () => true
		if (reason === 'frame') win.webContents.mainFrame = { url: page }
		if (reason === 'navigation') win.webContents.mainFrame.url = 'file:///other.html'
		if (reason === 'restart') {
			control.clear()
			control.prepare()
		}
		expect(await pending).toBeNull()
		expect(control.selected).toBe(false)
	})
})
