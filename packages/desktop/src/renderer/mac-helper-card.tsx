import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { ComputerBackendView } from '../shared/computer-protocol.js'
import type { DesktopApi, MacHelperAction, MacHelperStatus } from '../shared/protocol.js'
import { ArrowUpRightIcon, CheckIcon, InfoIcon, ShieldCheckIcon, XIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './mac-helper-card.css'

type Bridge = Pick<DesktopApi, 'macHelperAction' | 'macHelperPermissions'>
type Placement = 'settings' | 'first-run' | 'chat'

/** A backend notice can prompt a fresh check. The native bridge decides what app to check. */
export function macHelperNeedsCheck(backend?: ComputerBackendView): boolean {
	return (
		!!backend?.fallbackReason &&
		(backend.backend === 'osascript + namzu-helper' || backend.backend === 'osascript')
	)
}

export function macHelperAllowed(status?: MacHelperStatus): boolean {
	return status?.status === 'ready' && status.accessibility && status.screenCapture
}

/** A second focus or a change of conversation retires earlier reads, even if they finish last. */
export function watchMacHelper(
	read: NonNullable<Bridge['macHelperPermissions']>,
	checking: () => void,
	show: (value: MacHelperStatus) => void,
): () => void {
	let sequence = 0
	const refresh = async () => {
		const mine = ++sequence
		checking()
		const value = await read().catch(() => ({ status: 'unavailable', reason: 'failed' }) as const)
		if (mine === sequence) show(value)
	}
	void refresh()
	window.addEventListener('focus', refresh)
	return () => {
		sequence++
		window.removeEventListener('focus', refresh)
	}
}

const grants = [
	{ action: 'accessibility', label: 'Accessibility' },
	{ action: 'screenCapture', label: 'Screen Recording' },
] as const

const dragHelp =
	'Choose a permission marked Needed. Drag Namzu Computer Use into the list in System Settings and turn it on.'

const olderHelp =
	'If an older Namzu Computer Use row is already in the list, remove it first with the minus button, then add this one.'

const unavailable = {
	compiler: 'Install the Xcode Command Line Tools to build Namzu Computer Use, then check again.',
	disabled: 'Namzu Computer Use is disabled on this Mac. Enable it before checking again.',
	system: 'Namzu Computer Use needs macOS 14 or later.',
	failed: 'Namzu couldn’t prepare the helper. Check again from your Mac’s desktop.',
}

/** Only a drag gesture starts a native file drag. A click or keyboard activation opens Finder. */
function HelperChip({ act, hint }: { act: (action: MacHelperAction) => void; hint: string }) {
	const dragged = useRef(false)
	return (
		<button
			type="button"
			className="mac-helper-chip"
			aria-describedby={hint}
			draggable
			onPointerDown={() => {
				dragged.current = false
			}}
			onDragStart={(event) => {
				event.preventDefault()
				event.stopPropagation()
				dragged.current = true
				act('drag')
			}}
			onClick={(event) => {
				if (!dragged.current || event.detail === 0) act('reveal')
			}}
		>
			<span className="mac-helper-tile" aria-hidden="true" />
			<span>
				Namzu Computer Use<span className="mac-helper-sub">Show in Finder</span>
			</span>
			<span className="mac-helper-grip" aria-hidden="true" />
		</button>
	)
}

export function MacHelperView({
	placement,
	status,
	busy,
	error,
	check,
	act,
	dismiss,
}: {
	placement: Placement
	status?: MacHelperStatus
	busy: boolean
	error?: string
	check: () => void
	act: (action: MacHelperAction) => void
	dismiss?: () => void
}) {
	const label = useId()
	const hint = useId()
	const ready = status?.status === 'ready'
	const allowed = macHelperAllowed(status)
	// Its name on this Mac: macOS 27 calls the Accessibility switch something else.
	const accessibility =
		(status?.status === 'ready' ? status.accessibilityName : undefined) ?? 'Accessibility'
	const message = !status
		? busy
			? 'Checking Namzu Computer Use on this Mac…'
			: 'Prepare Namzu Computer Use to check access to your screen, mouse and keyboard.'
		: !ready
			? unavailable[status.reason]
			: allowed
				? `${accessibility} and Screen Recording are on for Namzu Computer Use.`
				: status.olderHelper && olderHelp
	return (
		<section className="mac-helper" data-placement={placement} aria-labelledby={label}>
			<div className="mac-helper-head">
				<ShieldCheckIcon aria-hidden="true" className="size-4" />
				<h3 id={label}>Mac permissions</h3>
				{ready && !allowed && (
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									variant="ghost-muted"
									size="icon-xs"
									aria-label="How to grant Mac permissions"
								/>
							}
						>
							<InfoIcon aria-hidden="true" />
						</TooltipTrigger>
						<TooltipPopup side="bottom">{dragHelp}</TooltipPopup>
					</Tooltip>
				)}
				<Button size="xs" variant="outline" disabled={busy} onClick={check}>
					{busy ? 'Checking…' : status ? 'Check again' : 'Prepare helper'}
				</Button>
				{dismiss && (
					<Button
						size="icon-xs"
						variant="ghost-muted"
						aria-label="Dismiss Mac permissions"
						onClick={dismiss}
					>
						<XIcon aria-hidden="true" />
					</Button>
				)}
			</div>
			{message && <output>{message}</output>}
			{ready && !allowed && (
				<div className="mac-helper-controls">
					<div className="mac-helper-grants">
						{grants.map(({ action, label: known }) => {
							const label = action === 'accessibility' ? accessibility : known
							return (
								<button
									key={action}
									type="button"
									className="mac-helper-grant"
									aria-label={`Open ${label} in System Settings, ${status[action] ? 'allowed' : 'needed'}`}
									onClick={() => act(action)}
								>
									<span>{label}</span>
									<span data-granted={status[action]}>
										{status[action] ? 'Allowed' : 'Needed'}
										{status[action] ? (
											<CheckIcon aria-hidden="true" />
										) : (
											<ArrowUpRightIcon aria-hidden="true" />
										)}
									</span>
								</button>
							)
						})}
					</div>
					<span id={hint} hidden>
						{dragHelp}
					</span>
					<HelperChip act={act} hint={hint} />
				</div>
			)}
			{error && <p role="alert">{error}</p>}
		</section>
	)
}

/** Settings and first run wait for Prepare. Chat checks after an explicit request or backend warning. */
export function MacHelperCard({
	api,
	placement,
	fallback = null,
}: {
	api?: Bridge
	placement: Placement
	fallback?: ReactNode
}) {
	const read = api?.macHelperPermissions
	const action = api?.macHelperAction
	const [request, setRequest] = useState(placement === 'chat' ? 1 : 0)
	const [status, setStatus] = useState<MacHelperStatus>()
	const [busy, setBusy] = useState(false)
	const [dismissed, setDismissed] = useState(false)
	const [error, setError] = useState<string>()
	const hide = dismissed || (placement === 'chat' && macHelperAllowed(status))
	useEffect(() => {
		if (!action || !read || hide || !request) return
		// Keep the previous chip live. Focusing the window can be the start of a drag.
		return watchMacHelper(
			read,
			() => setBusy(true),
			(value) => {
				setStatus(value)
				setBusy(false)
			},
		)
	}, [action, read, hide, request])
	if (!action || !read || hide) return fallback
	return (
		<MacHelperView
			placement={placement}
			status={status}
			busy={busy || (!status && request > 0)}
			error={error}
			check={() => {
				setError(undefined)
				setRequest((n) => n + 1)
			}}
			act={(kind) => {
				setError(undefined)
				void action(kind).catch(() => {
					setError(
						kind === 'drag'
							? 'Couldn’t start the drag. Choose Show in Finder and drag from there.'
							: kind === 'reveal'
								? 'Couldn’t show Namzu Computer Use in Finder. Check again.'
								: 'Open Privacy & Security in System Settings to change this permission.',
					)
				})
			}}
			dismiss={placement === 'chat' ? () => setDismissed(true) : undefined}
		/>
	)
}
