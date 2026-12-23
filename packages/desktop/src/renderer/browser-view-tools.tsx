import { ChevronDownIcon, ChevronUpIcon, XIcon } from 'lucide-react'
import {
	type KeyboardEvent,
	type MutableRefObject,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from 'react'
import {
	BROWSER_DEVICES,
	BROWSER_DEVICE_MAX,
	BROWSER_DEVICE_MIN,
	type BrowserDevice,
	type BrowserPaneRequest,
	type BrowserTabView,
	tabTakesViewSize,
} from '../shared/browser-pane.js'
import { BROWSER_PANE_FIND_EVENT, type BrowserFindCommand } from '../shared/pane-keys.js'
import { CheckIcon, MoreHorizontalIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'

type Act = (request: BrowserPaneRequest) => void

/**
 * Find in the active page. The bar belongs to the tab it was opened on: another tab shows none, and
 * the words are still there on the way back.
 */
export function useBrowserFind(tab: BrowserTabView | undefined, act: Act | undefined) {
	// The words the field holds, ahead of what the page has answered.
	const [open, setOpen] = useState<{ tabId: string; text: string }>()
	const [asked, setAsked] = useState(0)
	// Set by asking for Find, spent by the field: a bar that only comes back takes no keys.
	const wanted = useRef(false)
	const latest = useRef({ tab, act, open })
	latest.current = { tab, act, open }
	// The host remembers a search the page is under, so the bar comes back with its pane.
	const shown =
		tab && open?.tabId === tab.id
			? open
			: tab?.found
				? { tabId: tab.id, text: tab.found.text }
				: undefined

	const run = useRef((command: BrowserFindCommand) => {
		const { tab, act, open } = latest.current
		if (!tab || !act || tab.dormant) return
		const text = open?.tabId === tab.id ? open.text : tab.found?.text
		if (text !== undefined && command !== 'open') {
			if (text) act({ kind: 'find', text, back: command === 'previous' })
			return
		}
		setOpen({ tabId: tab.id, text: text ?? '' })
		wanted.current = true
		setAsked((value) => value + 1)
	})
	useEffect(() => {
		const listen = (event: Event) => run.current((event as CustomEvent<BrowserFindCommand>).detail)
		window.addEventListener(BROWSER_PANE_FIND_EVENT, listen)
		return () => window.removeEventListener(BROWSER_PANE_FIND_EVENT, listen)
	}, [])

	return {
		open: () => run.current('open'),
		bar: shown ? (
			<FindBar
				text={shown.text}
				found={tab?.found}
				asked={asked}
				wanted={wanted}
				onText={(text) => {
					setOpen({ tabId: shown.tabId, text })
					act?.({ kind: 'find', text })
				}}
				onStep={(back) => {
					if (shown.text) act?.({ kind: 'find', text: shown.text, back })
				}}
				onClose={() => {
					setOpen(undefined)
					act?.({ kind: 'find', text: '' })
				}}
			/>
		) : null,
	}
}

function FindBar({
	text,
	found,
	asked,
	wanted,
	onText,
	onStep,
	onClose,
}: {
	text: string
	found: BrowserTabView['found']
	/** Raised each time Find is asked for, so the words are selected again. */
	asked: number
	wanted: MutableRefObject<boolean>
	onText: (text: string) => void
	onStep: (back: boolean) => void
	onClose: () => void
}) {
	const input = useRef<HTMLInputElement>(null)
	useEffect(() => {
		// Only when Find was asked for, not when the bar comes back with its pane or its tab.
		if (!asked || !wanted.current) return
		wanted.current = false
		input.current?.focus()
		input.current?.select()
	}, [asked, wanted])
	const count = found?.count ?? 0
	return (
		<search className="browser-find">
			<input
				ref={input}
				type="text"
				spellCheck={false}
				aria-label="Find in page"
				placeholder="Find in page"
				value={text}
				onChange={(event) => onText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === 'Escape') {
						event.preventDefault()
						event.stopPropagation()
						onClose()
					} else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
						event.preventDefault()
						onStep(event.shiftKey)
					}
				}}
			/>
			<output className="browser-find-count">
				{!text || !found ? '' : count ? `${found.at} of ${count}` : 'No matches'}
			</output>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label="Previous match"
				title="Previous match"
				disabled={!count}
				onClick={() => onStep(true)}
			>
				<ChevronUpIcon aria-hidden="true" />
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label="Next match"
				title="Next match"
				disabled={!count}
				onClick={() => onStep(false)}
			>
				<ChevronDownIcon aria-hidden="true" />
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label="Close find"
				title="Close find"
				onClick={onClose}
			>
				<XIcon aria-hidden="true" />
			</Button>
		</search>
	)
}

/** Arrow keys walk the rows; Enter, Space or a click commits. */
function walk(event: KeyboardEvent<HTMLElement>) {
	if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
	const items = [
		...event.currentTarget.querySelectorAll<HTMLButtonElement>('button.browser-options-row'),
	].filter((item) => !item.disabled)
	if (items.length === 0) return
	event.preventDefault()
	const at = items.indexOf(document.activeElement as HTMLButtonElement)
	const next =
		event.key === 'Home'
			? 0
			: event.key === 'End'
				? items.length - 1
				: event.key === 'ArrowDown'
					? (at + 1) % items.length
					: (at <= 0 ? items.length : at) - 1
	items[next]?.focus()
}

function Row({
	checked,
	disabled,
	onSelect,
	children,
}: {
	/** Present on a row that is one of a set. */
	checked?: boolean
	disabled?: boolean
	onSelect: () => void
	children: ReactNode
}) {
	return (
		<button
			type="button"
			role={checked === undefined ? 'menuitem' : 'menuitemradio'}
			aria-checked={checked}
			disabled={disabled}
			className="menu-item browser-options-row"
			onClick={onSelect}
		>
			<span className="menu-label">{children}</span>
			{checked && (
				<span className="menu-check" aria-hidden="true">
					<CheckIcon />
				</span>
			)}
		</button>
	)
}

const sameSize = (a: BrowserDevice, b: BrowserDevice): boolean =>
	a.width === b.width && a.height === b.height && a.mobile === b.mobile

/** The bar's one menu about how the page is shown: find, zoom and page size. */
export function BrowserPageOptions({
	tab,
	act,
	onFind,
	onCustom,
}: {
	tab: BrowserTabView | undefined
	act: Act | undefined
	onFind: () => void
	onCustom: () => void
}) {
	const [open, setOpen] = useState(false)
	const usable = Boolean(tab && act && !tab.dormant)
	const sized = usable && tab !== undefined && tabTakesViewSize(tab)
	const zoom = tab?.zoom ?? 100
	const custom = Boolean(
		tab?.device && !BROWSER_DEVICES.some((d) => sameSize(d, tab.device as BrowserDevice)),
	)
	const then = (run: () => void) => () => {
		setOpen(false)
		run()
	}
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button
						type="button"
						size="icon-xs"
						variant="ghost-muted"
						aria-label="Page options"
						title="Page options"
						disabled={!usable}
					/>
				}
			>
				<MoreHorizontalIcon aria-hidden="true" />
			</PopoverTrigger>
			<PopoverPopup side="bottom" align="end" padding="compact" className="browser-options-popup">
				<div role="menu" aria-label="Page options" className="browser-options" onKeyDown={walk}>
					<Row onSelect={then(onFind)}>Find in page</Row>
					<div className="menu-separator" aria-hidden="true" />
					<div className="menu-caption">Zoom · {zoom}%</div>
					<Row disabled={!sized} onSelect={then(() => act?.({ kind: 'zoom', step: 'in' }))}>
						Zoom in
					</Row>
					<Row disabled={!sized} onSelect={then(() => act?.({ kind: 'zoom', step: 'out' }))}>
						Zoom out
					</Row>
					<Row
						disabled={!sized || zoom === 100}
						onSelect={then(() => act?.({ kind: 'zoom', step: 'reset' }))}
					>
						Actual size
					</Row>
					<div className="menu-separator" aria-hidden="true" />
					<div className="menu-caption">Page size</div>
					<Row
						disabled={!sized}
						checked={!tab?.device}
						onSelect={then(() => act?.({ kind: 'device', device: null }))}
					>
						Fit the pane
					</Row>
					{BROWSER_DEVICES.map(({ id, label, width, height, mobile }) => (
						<Row
							key={id}
							disabled={!sized}
							checked={Boolean(tab?.device && sameSize(tab.device, { width, height, mobile }))}
							onSelect={then(() => act?.({ kind: 'device', device: { width, height, mobile } }))}
						>
							{label} · {width} × {height}
						</Row>
					))}
					<Row disabled={!sized} checked={custom} onSelect={then(onCustom)}>
						Custom size…
					</Row>
					{usable && !sized && (
						<p className="browser-options-note">Zoom and page size work on tabs you open.</p>
					)}
				</div>
			</PopoverPopup>
		</Popover>
	)
}

/** Width and height for a page size of the person's own, under the address bar. */
export function CustomSizeBar({
	start,
	onApply,
	onClose,
}: {
	start: BrowserDevice | undefined
	onApply: (device: BrowserDevice) => void
	onClose: () => void
}) {
	const [width, setWidth] = useState(String(start?.width ?? 1024))
	const [height, setHeight] = useState(String(start?.height ?? 768))
	const fits = (value: string): boolean => {
		const number = Number(value)
		return Number.isInteger(number) && number >= BROWSER_DEVICE_MIN && number <= BROWSER_DEVICE_MAX
	}
	const good = fits(width) && fits(height)
	const side = (label: string, value: string, set: (value: string) => void, first = false) => (
		<input
			type="number"
			inputMode="numeric"
			aria-label={label}
			aria-invalid={!fits(value) || undefined}
			min={BROWSER_DEVICE_MIN}
			max={BROWSER_DEVICE_MAX}
			value={value}
			// biome-ignore lint/a11y/noAutofocus: the person just asked for this field.
			autoFocus={first}
			onChange={(event) => set(event.target.value)}
		/>
	)
	return (
		<form
			className="browser-size"
			noValidate
			onSubmit={(event) => {
				event.preventDefault()
				if (!good) return
				onApply({ width: Number(width), height: Number(height), mobile: false })
				onClose()
			}}
			onKeyDown={(event) => {
				if (event.key !== 'Escape') return
				event.preventDefault()
				event.stopPropagation()
				onClose()
			}}
		>
			{side('Page width', width, setWidth, true)}
			<span aria-hidden="true">×</span>
			{side('Page height', height, setHeight)}
			<Button type="submit" size="xs" variant="outline" disabled={!good}>
				Apply
			</Button>
			<Button type="button" size="xs" variant="ghost-muted" onClick={onClose}>
				Cancel
			</Button>
			{!good && (
				<output className="browser-size-note">
					{BROWSER_DEVICE_MIN} to {BROWSER_DEVICE_MAX} pixels.
				</output>
			)}
		</form>
	)
}
