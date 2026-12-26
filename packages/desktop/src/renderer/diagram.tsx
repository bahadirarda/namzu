import { Dialog } from '@base-ui/react/dialog'
import { Code, Eye, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import {
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import type { Drawing, Palette } from './diagram-engine.js'
import { lazyEngine } from './lazy-engine.js'
import { watchSelectionSource } from './selection-source.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './dialog.css'
import './diagram.css'

const renderer = lazyEngine(() => import('./diagram-engine.js'))

/** A colour of the theme as `#rrggbb`, painted over `under` when it is see-through. */
function hexOf(value: string, under: string, ink: CanvasRenderingContext2D): string {
	ink.fillStyle = under
	ink.fillRect(0, 0, 1, 1)
	ink.fillStyle = value
	ink.fillRect(0, 0, 1, 1)
	const [red = 0, green = 0, blue = 0] = ink.getImageData(0, 0, 1, 1).data
	return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`
}

/** The window's colours and type as the renderer wants them. */
function readPalette(): Palette | undefined {
	if (typeof document === 'undefined' || !document.body) return undefined
	const probe = document.createElement('span')
	probe.style.display = 'none'
	document.body.append(probe)
	const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
	const root = getComputedStyle(document.documentElement)
	const color = (name: string, under: string): string => {
		probe.style.color = `var(${name})`
		return ink ? hexOf(getComputedStyle(probe).color, under, ink) : under
	}
	const dark = document.documentElement.classList.contains('dark')
	const background = color('--background', dark ? '#181818' : '#ffffff')
	const palette: Palette = {
		dark,
		// The system's own face: the frame a diagram is measured in has the fonts of the system alone.
		font: root.getPropertyValue('--font-sans-system').trim() || 'sans-serif',
		background,
		surface: color('--diagram-surface', background),
		raised: color('--diagram-raised', background),
		text: color('--foreground', background),
		line: color('--muted-foreground', background),
		border: color('--diagram-border', background),
		series: [1, 2, 3, 4, 5, 6].map((index) => color(`--diagram-series-${index}`, background)),
		plot: [1, 2, 3, 4, 5, 6].map((index) => color(`--diagram-plot-${index}`, background)),
	}
	probe.remove()
	return palette
}

let theme: { key: string; palette: Palette } | undefined
const themeListeners = new Set<() => void>()
let themeWatch: MutationObserver | undefined

function refreshTheme(): void {
	const palette = readPalette()
	if (!palette) return
	const key = JSON.stringify(palette)
	if (key === theme?.key) return
	theme = { key, palette }
	for (const listener of themeListeners) listener()
}

function subscribeTheme(listener: () => void): () => void {
	themeListeners.add(listener)
	if (!themeWatch && typeof MutationObserver !== 'undefined') {
		themeWatch = new MutationObserver(refreshTheme)
		themeWatch.observe(document.documentElement, { attributes: true })
	}
	refreshTheme()
	return () => {
		themeListeners.delete(listener)
		if (themeListeners.size) return
		themeWatch?.disconnect()
		themeWatch = undefined
	}
}

const currentTheme = () => theme

const drawings = new Map<string, Drawing | Error>()
const drawingNow = new Map<string, Promise<void>>()
/** How many mounted blocks wait for each, so one that was left behind is not drawn. */
const waiting = new Map<string, number>()

function keep(key: string, result: Drawing | Error): void {
	if (drawings.size >= 100) drawings.delete(drawings.keys().next().value as string)
	drawings.set(key, result)
}

const SIZES_KEY = 'namzu.diagram-sizes'

function hashOf(code: string): string {
	let hash = 0x811c9dc5
	for (let at = 0; at < code.length; at++)
		hash = Math.imul(hash ^ code.charCodeAt(at), 0x01000193) >>> 0
	return `${code.length}:${hash.toString(36)}`
}

type Size = [hash: string, width: number, height: number]

function storedSizes(): Size[] {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(SIZES_KEY) ?? '[]')
		return Array.isArray(value)
			? value.filter(
					(item): item is Size =>
						Array.isArray(item) && typeof item[1] === 'number' && typeof item[2] === 'number',
				)
			: []
	} catch {
		return []
	}
}

/** The size a diagram was drawn at before, so the room for it is there before it is drawn again. */
function rememberedSize(code: string): { width: number; height: number } | undefined {
	const hash = hashOf(code)
	const found = storedSizes().find((item) => item[0] === hash)
	return found && { width: found[1], height: found[2] }
}

function rememberSize(code: string, width: number, height: number): void {
	const hash = hashOf(code)
	const rest = storedSizes().filter((item) => item[0] !== hash)
	try {
		localStorage.setItem(SIZES_KEY, JSON.stringify([[hash, width, height], ...rest].slice(0, 60)))
	} catch {
		// The room is only a convenience.
	}
}

/**
 * A label's plain words are styled by the classes of the box they stand in, so they would take its
 * fill and not show.
 */
const PLAIN_WORDS = '[data-plain-words]>text{fill:var(--foreground)!important}'

/** Puts a drawing into the shadow of `host`, where its style rules reach nothing else. */
function mount(host: HTMLElement, drawing: Drawing, style: string): SVGSVGElement {
	const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
	const sheet = document.createElement('style')
	sheet.textContent = style + PLAIN_WORDS
	const svg = document.importNode(drawing.svg, true)
	root.replaceChildren(sheet, svg)
	return svg
}

function Drawn({ drawing, code }: { drawing: Drawing; code: string }) {
	const host = useRef<HTMLDivElement>(null)
	useEffect(watchSelectionSource, [])
	useLayoutEffect(() => {
		const element = host.current
		if (!element) return
		const svg = mount(element, drawing, 'svg{display:block;height:auto;margin-inline:auto}')
		// A short left-to-right flowchart scrolls rather than shrinking past what can be read.
		if (drawing.height <= 500 && /^[ \t]*(?:flowchart|graph)[ \t]+LR\b/m.test(code))
			svg.style.minWidth = `min(${Math.round(drawing.width * 0.6)}px, (40rem - 100%) * 9999)`
		const reachable = () => {
			element.tabIndex = element.scrollWidth > element.clientWidth ? 0 : -1
		}
		reachable()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(reachable)
		observer.observe(element)
		return () => observer.disconnect()
	}, [drawing, code])
	const described = [
		drawing.title?.replace(/\.$/, ''),
		drawing.description || drawing.words.join(', '),
	]
	const label = `Mermaid diagram: ${described.filter(Boolean).join('. ')}`
	return (
		<div
			ref={host}
			className="diagram-drawing"
			role="img"
			aria-label={label.length > 400 ? `${label.slice(0, 399)}\u2026` : label}
			data-diagram-words={drawing.words.join('\n')}
			data-find-skip=""
			dir="ltr"
		/>
	)
}

function ActionButton({
	label,
	onClick,
	popup,
	children,
}: { label: string; onClick: () => void; popup?: boolean; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						size="icon-xs"
						variant="ghost-muted"
						className="size-6"
						aria-label={label}
						aria-haspopup={popup ? 'dialog' : undefined}
						onClick={onClick}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup>{label}</TooltipPopup>
		</Tooltip>
	)
}

const ZOOM_STEP = 1.25
const ZOOM_MAX = 8

/** A drawing shown large: zoomed with the buttons or Ctrl/Command and the wheel, moved by dragging. */
function Enlarged({ drawing, onClose }: { drawing: Drawing; onClose: () => void }) {
	const [stage, setStage] = useState<HTMLElement | null>(null)
	const [host, setHost] = useState<HTMLDivElement | null>(null)
	/** `undefined` fits the drawing into the room. */
	const [scale, setScale] = useState<number>()
	const [room, setRoom] = useState({ width: 0, height: 0 })
	// A very wide one is not shrunk to fit: it stays tall enough to read and scrolls.
	const wide = drawing.width > 4 * drawing.height && drawing.width * 0.8 > room.width
	const fit = !(room.width && room.height)
		? 1
		: wide
			? Math.min(1, Math.max(room.width / drawing.width, 72 / drawing.height))
			: Math.min(1, room.width / drawing.width, room.height / drawing.height)
	const shown = scale ?? fit
	const latest = useRef(fit)
	latest.current = fit
	const zoom = useRef((factor: number) =>
		setScale((current) =>
			Math.min(
				ZOOM_MAX,
				Math.max(Math.min(0.25, latest.current), (current ?? latest.current) * factor),
			),
		),
	).current
	useLayoutEffect(() => {
		if (host)
			mount(host, drawing, 'svg{display:block;width:100%;max-width:none !important;height:auto}')
	}, [host, drawing])
	useLayoutEffect(() => {
		if (!stage) return
		const measure = () => setRoom({ width: stage.clientWidth, height: stage.clientHeight })
		measure()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(measure)
		observer.observe(stage)
		return () => observer.disconnect()
	}, [stage])
	useEffect(() => {
		if (!stage) return
		const onWheel = (event: WheelEvent) => {
			if (!event.ctrlKey && !event.metaKey) return
			event.preventDefault()
			zoom(Math.exp(-event.deltaY / 240))
		}
		stage.addEventListener('wheel', onWheel, { passive: false })
		return () => stage.removeEventListener('wheel', onWheel)
	}, [stage, zoom])
	const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (!stage || event.button !== 0) return
		drag.current = {
			x: event.clientX,
			y: event.clientY,
			left: stage.scrollLeft,
			top: stage.scrollTop,
		}
		stage.setPointerCapture?.(event.pointerId)
	}
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const start = drag.current
		if (!start || !stage) return
		stage.scrollLeft = start.left - (event.clientX - start.x)
		stage.scrollTop = start.top - (event.clientY - start.y)
	}
	const endDrag = () => {
		drag.current = undefined
	}
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup diagram-dialog"
						style={{ width: `min(90vw, ${Math.max(720, drawing.width + 48)}px)` }}
					>
						<div className="diagram-dialog-head">
							<Dialog.Title className="sr-only">Diagram</Dialog.Title>
							<ActionButton label="Zoom out" onClick={() => zoom(1 / ZOOM_STEP)}>
								<ZoomOut aria-hidden="true" />
							</ActionButton>
							<ActionButton label="Reset zoom" onClick={() => setScale(undefined)}>
								<RotateCcw aria-hidden="true" />
							</ActionButton>
							<ActionButton label="Zoom in" onClick={() => zoom(ZOOM_STEP)}>
								<ZoomIn aria-hidden="true" />
							</ActionButton>
							<Dialog.Close
								render={
									<Button
										size="icon-xs"
										variant="ghost-muted"
										className="diagram-dialog-close size-6"
										aria-label="Close"
									/>
								}
							>
								<X aria-hidden="true" />
							</Dialog.Close>
						</div>
						<section
							ref={setStage}
							className="diagram-stage"
							style={{ height: `min(70vh, ${Math.max(240, drawing.height + 8)}px)` }}
							aria-label="Diagram, scrolls when it is larger than this window"
							// biome-ignore lint/a11y/noNoninteractiveTabindex: A scrolling region needs keyboard focus.
							tabIndex={0}
							onPointerDown={onPointerDown}
							onPointerMove={onPointerMove}
							onPointerUp={endDrag}
							onPointerCancel={endDrag}
						>
							<div
								ref={setHost}
								className="diagram-stage-drawing"
								dir="ltr"
								style={{ width: `${drawing.width * shown}px` }}
							/>
						</section>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/**
 * A `mermaid` block of a reply, drawn. Until the block is complete there is room for it and nothing
 * half drawn; one that cannot be drawn shows `block`, its source, and says so. With `sourceBelow`
 * the source stands under the drawing at all times, so there is nothing to switch between.
 */
export function Diagram({
	code,
	complete,
	block,
	sourceBelow = false,
}: { code: string; complete: boolean; block: ReactNode; sourceBelow?: boolean }) {
	const { engine, failed: unloaded } = renderer.use()
	const look = useSyncExternalStore(subscribeTheme, currentTheme, () => undefined)
	const [, redraw] = useReducer((count: number) => count + 1, 0)
	const [toggled, setToggled] = useState<'source' | 'drawing'>()
	const [enlarged, setEnlarged] = useState(false)
	const key = look ? `${look.key}\n${code}` : undefined
	const result = complete && key ? drawings.get(key) : undefined
	// A theme that changes keeps the old drawing until the new one is there.
	const last = useRef<{ code: string; drawing: Drawing } | undefined>(undefined)
	if (result && !(result instanceof Error)) last.current = { code, drawing: result }
	const failed = result instanceof Error || (unloaded && complete)
	const drawing =
		!failed && complete && last.current?.code === code ? last.current.drawing : undefined
	const showSource = !sourceBelow && toggled === 'source'

	useEffect(() => {
		if (!engine || !complete || !key || !look || drawings.has(key)) return
		let current = true
		waiting.set(key, (waiting.get(key) ?? 0) + 1)
		let pending = drawingNow.get(key)
		if (!pending) {
			pending = engine
				.draw(code, look.palette, () => waiting.has(key))
				.then(
					(drawn) => {
						keep(key, drawn)
						if (!/^[ \t]*(?:gantt|C4\w+)\b/m.test(code))
							rememberSize(code, drawn.width, drawn.height)
					},
					(error: unknown) => {
						if (error instanceof Error && error.name === 'Unwanted') return
						keep(key, error instanceof Error ? error : new Error(String(error)))
					},
				)
				.finally(() => drawingNow.delete(key))
			drawingNow.set(key, pending)
		}
		void pending.then(() => {
			if (current) redraw()
		})
		return () => {
			current = false
			const left = (waiting.get(key) ?? 1) - 1
			if (left > 0) waiting.set(key, left)
			else waiting.delete(key)
		}
	}, [engine, complete, key, look, code])

	// Looked up again once the block is complete: what was there while it streamed was a part of it.
	const size = useMemo(() => (complete ? rememberedSize(code) : undefined), [complete, code])
	const actions = !failed && (drawing || toggled !== undefined)
	return (
		<div className="diagram" aria-busy={!failed && !drawing && !showSource ? true : undefined}>
			{failed && (
				<p className="diagram-note" role="note">
					This diagram could not be drawn, so its source is shown.
				</p>
			)}
			{/* The row is there before its buttons are, so they arrive without moving the page. */}
			{!failed && (
				<div className="diagram-actions">
					{actions && !sourceBelow && (
						<ActionButton
							label={showSource ? 'Preview' : 'View source'}
							onClick={() => setToggled(showSource ? 'drawing' : 'source')}
						>
							{showSource ? <Eye aria-hidden="true" /> : <Code aria-hidden="true" />}
						</ActionButton>
					)}
					{drawing && !showSource && (
						<ActionButton label="Expand diagram" popup onClick={() => setEnlarged(true)}>
							<Maximize2 aria-hidden="true" />
						</ActionButton>
					)}
				</div>
			)}
			{showSource || (failed && !sourceBelow) ? (
				block
			) : failed ? null : drawing ? (
				<div className="diagram-frame">
					<Drawn drawing={drawing} code={code} />
				</div>
			) : (
				<div className="diagram-frame">
					<div
						className="diagram-skeleton"
						data-sized={size ? '' : undefined}
						style={size && { aspectRatio: `${size.width} / ${size.height}`, maxWidth: size.width }}
					/>
				</div>
			)}
			{sourceBelow && block}
			{enlarged && drawing && <Enlarged drawing={drawing} onClose={() => setEnlarged(false)} />}
		</div>
	)
}
