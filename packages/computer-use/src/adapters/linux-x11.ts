import type {
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseResult,
	DisplayGeometry,
	DisplayInfo,
	FocusWindowResult,
	MouseButton,
	Point,
	ScreenArea,
	ScrollDirection,
	UiActResult,
	UiElementAction,
	UiSnapshot,
	UiSnapshotOptions,
	WindowInfo,
} from '@namzu/sdk'
import { sendUnlessSecure } from '../secure-fields.js'
import { hasExecutable, runCommand, runCommandOrThrow } from '../util/spawn.js'
import type { AtspiSurface } from './linux-atspi/surface.js'
import { type Adapter, AdapterUnavailableError } from './types.js'
import { type X11Screenshot, canCaptureX11, captureX11Screen } from './x11/capture.js'

const MOUSE_BUTTON_CODE: Readonly<Record<MouseButton, string>> = {
	left: '1',
	middle: '2',
	right: '3',
}

// xdotool scroll = button 4 (up) / 5 (down) / 6 (left) / 7 (right)
const SCROLL_BUTTON_CODE: Readonly<Record<ScrollDirection, string>> = {
	up: '4',
	down: '5',
	left: '6',
	right: '7',
}

interface ProbeResult {
	readonly hasXdotool: boolean
	readonly hasMaim: boolean
	/** The X server can be read through its own protocol, with no helper program. */
	readonly hasBuiltinCapture: boolean
	readonly hasXrandr: boolean
	readonly hasXclip: boolean
}

async function probe(
	options: LinuxX11AdapterOptions,
	has = hasExecutable,
	canCapture = canCaptureX11,
): Promise<ProbeResult> {
	const [hasXdotool, hasMaim, hasBuiltinCapture, hasXrandr, hasXclip] = await Promise.all([
		has('xdotool'),
		has('maim'),
		options.capture ? Promise.resolve(true) : canCapture(options.env),
		has('xrandr'),
		has('xclip'),
	])
	return { hasXdotool, hasMaim, hasBuiltinCapture, hasXrandr, hasXclip }
}

/** What the adapter offers with these programs on PATH and, or not, AT-SPI. */
function x11Capabilities(probeResult: ProbeResult, hasAtspi: boolean): ComputerUseCapabilities {
	return Object.freeze({
		...(hasAtspi ? { windows: true, uiTree: true } : {}),
		displayServer: 'x11',
		screenshot: probeResult.hasMaim || probeResult.hasBuiltinCapture,
		mouse: probeResult.hasXdotool,
		keyboard: probeResult.hasXdotool,
		cursorPosition: probeResult.hasXdotool,
		clipboard: probeResult.hasXclip,
		supportedActions: Object.freeze([
			...(probeResult.hasMaim || probeResult.hasBuiltinCapture ? ['screenshot' as const] : []),
			...(probeResult.hasXdotool
				? [
						'cursor_position' as const,
						'mouse_move' as const,
						'mouse_click' as const,
						'mouse_drag' as const,
						'scroll' as const,
						'type_text' as const,
						'key' as const,
					]
				: []),
		]),
	})
}

/**
 * The adapter's capabilities as far as they are known with nothing started. The display is not
 * asked: one that is named is taken to give pictures, and the start says when it does not.
 */
export async function plannedX11Capabilities(
	hasAtspi: boolean,
	env: NodeJS.ProcessEnv,
	has: (name: string) => Promise<boolean>,
): Promise<ComputerUseCapabilities> {
	const display = async () => !!env.DISPLAY
	return x11Capabilities(await probe({ env }, has, display), hasAtspi)
}

export interface LinuxX11AdapterOptions {
	/**
	 * Windows and controls through AT-SPI. Present, the adapter lists windows
	 * and offers the accessibility tree and acting on a control by ref, which
	 * reach the application without the person's pointer or keyboard.
	 */
	readonly atspi?: AtspiSurface
	/** Environment holding DISPLAY and XAUTHORITY for the built-in capture. */
	readonly env?: NodeJS.ProcessEnv
	/** Replaces the built-in capture (tests). */
	readonly capture?: () => Promise<X11Screenshot>
	/** Take screenshots with maim when it is installed, instead of the built-in capture. */
	readonly preferMaim?: boolean
}

export class LinuxX11Adapter implements Adapter {
	readonly capabilities: ComputerUseCapabilities
	private readonly atspi: AtspiSurface | undefined
	readonly backend: string
	private readonly useMaim: boolean
	private readonly capture: () => Promise<X11Screenshot>
	private readonly env: NodeJS.ProcessEnv | undefined

	private constructor(
		private readonly probeResult: ProbeResult,
		options: LinuxX11AdapterOptions = {},
	) {
		const atspi = options.atspi
		this.atspi = atspi
		this.env = options.env
		this.useMaim =
			probeResult.hasMaim && (options.preferMaim === true || !probeResult.hasBuiltinCapture)
		this.capture = options.capture ?? (() => captureX11Screen(options.env))
		this.backend = atspi ? 'xdotool + at-spi' : 'xdotool'
		this.capabilities = x11Capabilities(probeResult, atspi !== undefined)
	}

	static async create(options: LinuxX11AdapterOptions = {}): Promise<LinuxX11Adapter> {
		const probeResult = await probe(options)
		const missing: string[] = []
		if (!probeResult.hasXdotool) missing.push('xdotool')
		if (!probeResult.hasMaim && !probeResult.hasBuiltinCapture) missing.push('maim')
		if (missing.length > 0) {
			throw new AdapterUnavailableError(
				`LinuxX11Adapter requires ${missing.join(' and ')} — install via your package manager (apt/dnf/pacman)`,
				missing,
			)
		}
		return new LinuxX11Adapter(probeResult, options)
	}

	async getDisplayGeometry(): Promise<DisplayGeometry> {
		const geom = await this.run('xdotool', ['getdisplaygeometry'])
		const [wStr, hStr] = geom.stdout.toString('utf8').trim().split(/\s+/)
		const width = Number(wStr)
		const height = Number(hStr)
		if (!Number.isFinite(width) || !Number.isFinite(height)) {
			throw new Error(
				`LinuxX11Adapter: unexpected xdotool getdisplaygeometry output: ${geom.stdout.toString('utf8')}`,
			)
		}
		const scaleFactor = await this.detectScaleFactor()
		return { width, height, scaleFactor }
	}

	/** With AT-SPI, no press and no key goes into a password field. */
	async execute(action: ComputerUseAction): Promise<ComputerUseResult> {
		if (!this.atspi) return this.send(action)
		return sendUnlessSecure(
			action,
			this.atspi.secureCheck(async () => (await this.getDisplayGeometry()).width),
			(part) => this.send(part),
			(held): ComputerUseResult => ({ type: 'ok', ...held }),
		)
	}

	private async send(action: ComputerUseAction): Promise<ComputerUseResult> {
		switch (action.type) {
			case 'screenshot':
				return { type: 'screenshot', result: await this.screenshot() }
			case 'cursor_position':
				return { type: 'cursor_position', point: await this.cursorPosition() }
			case 'mouse_move':
				await this.run('xdotool', ['mousemove', String(action.to.x), String(action.to.y)])
				return { type: 'ok' }
			case 'mouse_click':
				await this.run('xdotool', [
					'mousemove',
					String(action.at.x),
					String(action.at.y),
					'click',
					MOUSE_BUTTON_CODE[action.button],
				])
				return { type: 'ok' }
			case 'mouse_drag':
				await this.mouseDrag(action.from, action.to, action.button)
				return { type: 'ok' }
			case 'scroll':
				await this.scroll(action.at, action.direction, action.amount)
				return { type: 'ok' }
			case 'type_text':
				await this.run('xdotool', ['type', '--delay', '12', '--', action.text])
				return { type: 'ok' }
			case 'key':
				await this.run('xdotool', ['key', '--', translateKeyCombo(action.keys)])
				return { type: 'ok' }
		}
	}

	async listWindows(): Promise<readonly WindowInfo[]> {
		return this.requireAtspi().listWindows()
	}

	/** A window whose place the tree does not say could be anywhere, so it covers everything. */
	async listScreenAreas(): Promise<readonly ScreenArea[]> {
		const anywhere = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 }
		return (await this.listWindows())
			.filter((window) => !window.minimized)
			.map(({ app, bounds }) => ({
				app,
				bounds: bounds.width > 0 && bounds.height > 0 ? bounds : anywhere,
			}))
	}

	async focusWindow(id: string): Promise<FocusWindowResult> {
		return this.requireAtspi().focusWindow(id)
	}

	async uiSnapshot(windowId?: string, options?: UiSnapshotOptions): Promise<UiSnapshot> {
		return this.requireAtspi().uiSnapshot(windowId, options)
	}

	async uiAct(ref: string, action: UiElementAction, value?: string): Promise<UiActResult> {
		return this.requireAtspi().uiAct(ref, action, value)
	}

	private requireAtspi(): AtspiSurface {
		if (!this.atspi)
			throw new Error(
				'LinuxX11Adapter: the accessibility service (AT-SPI) is not in use on this machine',
			)
		return this.atspi
	}

	private async screenshot() {
		const shot = await this.takeScreenshot()
		const dims = { width: shot.width, height: shot.height }
		// The capture covers the whole X screen — every monitor — whose origin is
		// (0, 0) and whose pixels are the ones xdotool moves through.
		const display: DisplayInfo = {
			id: 'screen',
			x: 0,
			y: 0,
			width: dims.width,
			height: dims.height,
			scaleFactor: await this.detectScaleFactor(),
			primary: true,
		}
		return {
			data: shot.data,
			mimeType: 'image/png' as const,
			width: dims.width,
			height: dims.height,
			display,
		}
	}

	/** xdotool and maim see the same environment (DISPLAY, XAUTHORITY) as the built-in capture. */
	private run(command: string, args: readonly string[]) {
		return this.env
			? runCommandOrThrow(command, args, { env: this.env })
			: runCommandOrThrow(command, args)
	}

	/** The built-in capture reads the X server directly; maim stays as the other way. */
	private async takeScreenshot(): Promise<X11Screenshot> {
		const viaMaim = async (): Promise<X11Screenshot> => {
			const result = await this.run('maim', ['-f', 'png'])
			return { data: result.stdout, ...decodePngDims(result.stdout) }
		}
		if (this.useMaim) return viaMaim()
		try {
			return await this.capture()
		} catch (e) {
			if (!this.probeResult.hasMaim) throw e
			return viaMaim()
		}
	}

	private async cursorPosition(): Promise<Point> {
		const result = await this.run('xdotool', ['getmouselocation', '--shell'])
		const text = result.stdout.toString('utf8')
		const x = Number(text.match(/^X=(-?\d+)$/m)?.[1])
		const y = Number(text.match(/^Y=(-?\d+)$/m)?.[1])
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			throw new Error(`LinuxX11Adapter: unexpected getmouselocation output: ${text}`)
		}
		return { x, y }
	}

	private async mouseDrag(from: Point, to: Point, button: MouseButton) {
		const btn = MOUSE_BUTTON_CODE[button]
		await this.run('xdotool', [
			'mousemove',
			String(from.x),
			String(from.y),
			'mousedown',
			btn,
			'mousemove',
			String(to.x),
			String(to.y),
			'mouseup',
			btn,
		])
	}

	private async scroll(at: Point, direction: ScrollDirection, amount: number) {
		const btn = SCROLL_BUTTON_CODE[direction]
		const args = ['mousemove', String(at.x), String(at.y), 'click', '--repeat', String(amount), btn]
		await this.run('xdotool', args)
	}

	private async detectScaleFactor(): Promise<number> {
		// X11 has no single scale factor for all displays; return 1 as the
		// documented default. xrandr can report dpi per-output but scaling is
		// a desktop-environment concept (GNOME/KDE/Sway) that varies and
		// Rust-equivalent tools don't solve either.
		return 1
	}
}

function translateKeyCombo(combo: string): string {
	// xdotool uses '+' separators directly and mostly understands the same names.
	// Normalise the few aliases where our input diverges.
	const parts = combo
		.split('+')
		.map((p) => p.trim())
		.filter(Boolean)
	const normalised = parts.map((p) => {
		const lower = p.toLowerCase()
		switch (lower) {
			case 'cmd':
			case 'command':
			case 'meta':
			case 'super':
			case 'win':
				return 'super'
			case 'ctrl':
			case 'control':
				return 'ctrl'
			case 'opt':
			case 'option':
			case 'alt':
				return 'alt'
			case 'enter':
			case 'return':
				return 'Return'
			case 'esc':
			case 'escape':
				return 'Escape'
			case 'tab':
				return 'Tab'
			case 'space':
				return 'space'
			case 'up':
				return 'Up'
			case 'down':
				return 'Down'
			case 'left':
				return 'Left'
			case 'right':
				return 'Right'
			case 'backspace':
				return 'BackSpace'
			case 'delete':
				return 'Delete'
			case 'forward_delete':
				return 'Delete'
			case 'home':
				return 'Home'
			case 'end':
				return 'End'
			case 'page_up':
				return 'Page_Up'
			case 'page_down':
				return 'Page_Down'
			default:
				return p
		}
	})
	return normalised.join('+')
}

function decodePngDims(buffer: Buffer): { width: number; height: number } {
	if (buffer.length < 24) {
		throw new Error('LinuxX11Adapter: screenshot buffer too small to contain PNG header')
	}
	return {
		width: buffer.readUInt32BE(16),
		height: buffer.readUInt32BE(20),
	}
}

export { translateKeyCombo as _translateKeyCombo, runCommand as _runCommand }
