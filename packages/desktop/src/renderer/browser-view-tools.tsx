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
	tabTakesPageSize,
	tabTakesViewSize,
} from '../shared/browser-pane.js'
import { BROWSER_PANE_FIND_EVENT, type BrowserFindCommand } from '../shared/pane-keys.js'
import type { AutoVerifyView } from '../shared/protocol.js'
import { CheckIcon, MoreHorizontalIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'

type Act = (request: BrowserPaneRequest) => void

/**
 * Where the keyboard goes when a bar under the address closes: the menu it came from. It stays in
 * the pane, so that Find asked for again is still the page's.
 */
function toPageOptions(from: Element | null) {
	from?.closest('[data-browser-pane]')?.querySelector<HTMLElement>('[data-page-options]')?.focus()
}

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
	const close = () => {
		toPageOptions(input.current)
		onClose()
	}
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
						close()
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
				onClick={close}
			>
				<XIcon aria-hidden="true" />
			</Button>
		</search>
	)
}

/** Arrow keys walk the rows; Enter, Space or a click commits. */
export function walk(event: KeyboardEvent<HTMLElement>) {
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

/** Reads and writes a conversation's "Auto-verify changes". */
export interface AutoVerifyControl {
	read(): Promise<AutoVerifyView | undefined>
	write(on: boolean): Promise<AutoVerifyView | undefined>
}

/** The tick turns at once, and goes back with the reason where the choice was not saved. */
export async function turnAutoVerify(
	control: AutoVerifyControl,
	was: AutoVerifyView,
	show: (view: AutoVerifyView) => void,
): Promise<void> {
	show({ on: !was.on })
	try {
		show((await control.write(!was.on)) ?? { on: was.on })
	} catch {
		show({ on: was.on, reason: 'Not saved.' })
	}
}

function Row({
	checked,
	box,
	disabled,
	onSelect,
	children,
}: {
	/** Present on a row that is one of a set. */
	checked?: boolean
	/** The row is a tick of its own, not one of a set. */
	box?: boolean
	disabled?: boolean
	onSelect: () => void
	children: ReactNode
}) {
	return (
		<button
			type="button"
			role={checked === undefined ? 'menuitem' : box ? 'menuitemcheckbox' : 'menuitemradio'}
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

/** The bar's one menu about the page: find, what to do with it, zoom and page size. */
export function BrowserPageOptions({
	tab,
	act,
	onFind,
	onCustom,
	autoVerify,
	onHistory,
	log,
}: {
	tab: BrowserTabView | undefined
	act: Act | undefined
	onFind: () => void
	onCustom: () => void
	/** Absent where the conversation has no such choice. */
	autoVerify?: AutoVerifyControl | undefined
	/** Shows the pages visited before; absent where the app keeps none. */
	onHistory?: () => void
	/** The server's log under the page; absent where no server has one. */
	log?: { shown: boolean; toggle: () => void } | undefined
}) {
	const [open, setOpen] = useState(false)
	// Kept with the conversation it was read for: another one never shows it.
	const [read, setRead] = useState<{ of: AutoVerifyControl; view: AutoVerifyView }>()
	const verify = read && read.of === autoVerify ? read.view : undefined
	// The file may have changed since: it is read again each time the menu opens.
	// biome-ignore lint/correctness/useExhaustiveDependencies: opening the menu is the trigger.
	useEffect(() => {
		if (!autoVerify) return
		let current = true
		void autoVerify
			.read()
			.then((view) => current && setRead(view ? { of: autoVerify, view } : undefined))
			.catch(() => undefined)
		return () => {
			current = false
		}
	}, [autoVerify, open])
	const usable = Boolean(tab && act && !tab.dormant)
	const zoomable = usable && tab !== undefined && tabTakesViewSize(tab)
	const sized = usable && tab !== undefined && tabTakesPageSize(tab)
	const zoom = tab?.zoom ?? 100
	// A blank tab and a page that did not load have nothing to copy, picture or print.
	const addressed = usable && Boolean(tab?.address)
	const shown = addressed && !tab?.error
	const web = addressed && /^https?:/i.test(tab?.address ?? '')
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
						data-page-options
						// The tick is the project’s, the history the app’s and the log the server’s, not the
						// page’s, so the menu opens for any of them alone.
						disabled={!usable && !onHistory && !verify && !log}
					/>
				}
			>
				<MoreHorizontalIcon aria-hidden="true" />
			</PopoverTrigger>
			<PopoverPopup
				side="bottom"
				align="end"
				padding="compact"
				className="browser-options-popup"
				data-browser-keys
			>
				<div role="menu" aria-label="Page options" className="browser-options" onKeyDown={walk}>
					<Row disabled={!usable} onSelect={then(onFind)}>
						Find in page
					</Row>
					{onHistory && <Row onSelect={then(onHistory)}>History</Row>}
					<div className="menu-separator" aria-hidden="true" />
					<Row disabled={!addressed} onSelect={then(() => act?.({ kind: 'copy-link' }))}>
						Copy link
					</Row>
					<Row disabled={!shown} onSelect={then(() => act?.({ kind: 'screenshot' }))}>
						Save screenshot
					</Row>
					<Row disabled={!shown} onSelect={then(() => act?.({ kind: 'print' }))}>
						Print…
					</Row>
					<Row
						disabled={!web}
						onSelect={then(() => tab && act?.({ kind: 'open-outside', tabId: tab.id }))}
					>
						Open in default browser
					</Row>
					<div className="menu-separator" aria-hidden="true" />
					<div className="menu-caption">Zoom · {zoom}%</div>
					<Row disabled={!zoomable} onSelect={then(() => act?.({ kind: 'zoom', step: 'in' }))}>
						Zoom in
					</Row>
					<Row disabled={!zoomable} onSelect={then(() => act?.({ kind: 'zoom', step: 'out' }))}>
						Zoom out
					</Row>
					<Row
						disabled={!zoomable || zoom === 100}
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
					{log && (
						<>
							<div className="menu-separator" aria-hidden="true" />
							<Row onSelect={then(log.toggle)}>
								{log.shown ? 'Hide server log' : 'Show server log'}
							</Row>
						</>
					)}
					{verify && autoVerify && (
						<>
							<div className="menu-separator" aria-hidden="true" />
							<Row
								box
								checked={verify.on}
								onSelect={() =>
									void turnAutoVerify(autoVerify, verify, (view) =>
										setRead({ of: autoVerify, view }),
									)
								}
							>
								Auto-verify changes
							</Row>
							{verify.reason && (
								<p className="browser-options-note" role="alert">
									{verify.reason}
								</p>
							)}
						</>
					)}
					{usable && !zoomable && (
						<p className="browser-options-note">
							{sized
								? 'Zoom works on tabs you open. The page size goes back when you hand the tab back.'
								: tab?.control === 'agent'
									? 'Zoom works on tabs you open. Take over this tab to change its page size.'
									: 'Zoom and page size work on tabs you open.'}
						</p>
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
	const form = useRef<HTMLFormElement>(null)
	const close = () => {
		toPageOptions(form.current)
		onClose()
	}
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
			ref={form}
			className="browser-size"
			noValidate
			onSubmit={(event) => {
				event.preventDefault()
				if (!good) return
				onApply({ width: Number(width), height: Number(height), mobile: false })
				close()
			}}
			onKeyDown={(event) => {
				if (event.key !== 'Escape') return
				event.preventDefault()
				event.stopPropagation()
				close()
			}}
		>
			{side('Page width', width, setWidth, true)}
			<span aria-hidden="true">×</span>
			{side('Page height', height, setHeight)}
			<Button type="submit" size="xs" variant="outline" disabled={!good}>
				Apply
			</Button>
			<Button type="button" size="xs" variant="ghost-muted" onClick={close}>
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
