import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { cn } from '../lib/utils.js'
import { FLOATING_PADDING } from './floating.js'

const TooltipProvider = TooltipPrimitive.Provider

/** What the trigger needs to know about the pointer over it, shared with its Tooltip. */
interface PointerState {
	/** The pointer has really moved over the trigger since it came in. */
	moved: boolean
	/** A hover open was held back because the pointer had not moved; the first real move opens it. */
	pending: (() => void) | null
}
const PointerMovedContext = createContext<{
	state: { current: PointerState }
	/** For a disabled trigger: React drops its mouse events, so hover opens and closes it from here. */
	disabledHover: { open: () => void; close: () => void }
} | null>(null)

/** The provider's delay (index.tsx), for the triggers it cannot time itself. */
const DISABLED_DELAY_MS = 300
/** The provider's linger, for the same triggers. */
const DISABLED_CLOSE_MS = 200

/**
 * The same wait and linger for a disabled trigger's tip, timed here: React drops the mouse events
 * that would tell the tooltip itself.
 */
export function disabledTip(show: (open: boolean) => void) {
	let held: { timer: ReturnType<typeof setTimeout>; shown: boolean; leaving: boolean } | undefined
	return {
		open: () => {
			if (held) {
				// Back over it before the tip went: it stays.
				if (held.leaving) clearTimeout(held.timer)
				held.leaving = false
				return
			}
			const next = {
				timer: setTimeout(() => {
					next.shown = true
					show(true)
				}, DISABLED_DELAY_MS),
				shown: false,
				leaving: false,
			}
			held = next
		},
		close: () => {
			if (!held || held.leaving) return
			clearTimeout(held.timer)
			const drop = () => {
				held = undefined
				show(false)
			}
			if (!held.shown) return drop()
			held.leaving = true
			held.timer = setTimeout(drop, DISABLED_CLOSE_MS)
		},
		dispose: () => clearTimeout(held?.timer),
	}
}

/**
 * A tooltip opens when the person points at it (the pointer moved over the trigger) or when the
 * trigger takes keyboard focus. A trigger that appears under a resting pointer, a layout that moves
 * under it, and focus put there by code are not asking for one: the browser still reports them as
 * a mouse enter, so a mere enter does not open it. An enter always arrives before its first move
 * (and a tooltip next to one already open opens at once, on the enter), so a held-back open is
 * released by the first real move over the trigger.
 */
function Tooltip(props: TooltipPrimitive.Root.Props) {
	const state = useRef<PointerState>({ moved: false, pending: null })
	const { onOpenChange, open: controlled, defaultOpen } = props
	const [inner, setInner] = useState(defaultOpen ?? false)
	const open = controlled ?? inner
	const [disabledHover] = useState(() => disabledTip(setInner))
	useEffect(() => disabledHover.dispose, [disabledHover])
	const shared = useMemo(() => ({ state, disabledHover }), [disabledHover])
	const guarded = useCallback(
		(next: boolean, details: TooltipPrimitive.Root.ChangeEventDetails) => {
			if (next && details.reason === 'trigger-hover' && !state.current.moved) {
				details.cancel()
				state.current.pending = () => {
					setInner(true)
					onOpenChange?.(true, details)
				}
				return
			}
			if (next && details.reason === 'trigger-focus' && !focusVisible(details.trigger)) {
				details.cancel()
				return
			}
			if (!next) state.current.pending = null
			setInner(next)
			onOpenChange?.(next, details)
		},
		[onOpenChange],
	)
	return (
		<PointerMovedContext.Provider value={shared}>
			<TooltipPrimitive.Root {...props} open={open} onOpenChange={guarded} />
		</PointerMovedContext.Provider>
	)
}

function focusVisible(target: Element | undefined): boolean {
	if (!target) return true
	try {
		return target.matches(':focus-visible')
	} catch {
		return true
	}
}

function TooltipTrigger({
	onPointerMove,
	onPointerLeave,
	...props
}: TooltipPrimitive.Trigger.Props) {
	const shared = useContext(PointerMovedContext)
	return (
		<TooltipPrimitive.Trigger
			data-slot="tooltip-trigger"
			{...props}
			onPointerMove={(event: ReactPointerEvent<HTMLElement>) => {
				// A pointer nobody moved reports no movement, which is what a layout shifting under it looks like.
				if (shared && (event.movementX !== 0 || event.movementY !== 0)) {
					shared.state.current.moved = true
					const release = shared.state.current.pending
					shared.state.current.pending = null
					release?.()
					if (event.currentTarget.matches(':disabled')) shared.disabledHover.open()
				}
				;(onPointerMove as ((e: ReactPointerEvent<HTMLElement>) => void) | undefined)?.(event)
			}}
			onPointerLeave={(event: ReactPointerEvent<HTMLElement>) => {
				if (shared) {
					shared.state.current = { moved: false, pending: null }
					shared.disabledHover.close()
				}
				;(onPointerLeave as ((e: ReactPointerEvent<HTMLElement>) => void) | undefined)?.(event)
			}}
		/>
	)
}

function TooltipPopup({
	className,
	align = 'center',
	sideOffset = 4,
	side = 'top',
	variant = 'default',
	anchor,
	positionerClassName,
	children,
	...props
}: TooltipPrimitive.Popup.Props & {
	positionerClassName?: string
	align?: TooltipPrimitive.Positioner.Props['align']
	side?: TooltipPrimitive.Positioner.Props['side']
	sideOffset?: TooltipPrimitive.Positioner.Props['sideOffset']
	/** `code` renders monospace content that breaks anywhere, for paths and commands. `glass` looks as `default` does. */
	variant?: 'default' | 'glass' | 'code'
	anchor?: TooltipPrimitive.Positioner.Props['anchor']
}) {
	return (
		<TooltipPrimitive.Portal>
			<TooltipPrimitive.Positioner
				collisionPadding={FLOATING_PADDING}
				align={align}
				anchor={anchor}
				className={cn(
					'pointer-events-none z-(--z-tooltip) h-(--positioner-height) w-(--positioner-width) max-w-(--available-width) transition-[top,left,right,bottom,transform] data-instant:transition-none',
					positionerClassName,
				)}
				data-slot="tooltip-positioner"
				side={side}
				sideOffset={sideOffset}
			>
				<TooltipPrimitive.Popup
					className={cn(
						// One near-black bubble for every tooltip. Text that asks for the foreground or the muted
						// colour inside it gets the bubble's own, so it reads in both themes.
						'relative flex h-(--popup-height,auto) w-(--popup-width,auto) origin-(--transform-origin) text-balance rounded-(--radius-chip) bg-(--tooltip-background) text-(--tooltip-foreground) text-sm shadow-[var(--shadow-popover)] transition-[width,height,scale,opacity] [--foreground:var(--tooltip-foreground)] [--muted-foreground:var(--tooltip-muted-foreground)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0',
						// One wrap width for prose; code dumps get more room and break anywhere.
						variant === 'code'
							? 'max-w-60 wrap-anywhere text-left font-mono'
							: 'max-w-60 wrap-anywhere whitespace-normal',
						className,
					)}
					data-slot="tooltip-popup"
					{...props}
				>
					<TooltipPrimitive.Viewport
						className="relative size-full overflow-clip px-(--viewport-inline-padding) py-1 [--viewport-inline-padding:--spacing(2)] data-instant:transition-none **:data-current:data-ending-style:opacity-0 **:data-current:data-starting-style:opacity-0 **:data-previous:data-ending-style:opacity-0 **:data-previous:data-starting-style:opacity-0 **:data-current:w-[calc(var(--popup-width)-2*var(--viewport-inline-padding)-2px)] **:data-previous:w-[calc(var(--popup-width)-2*var(--viewport-inline-padding)-2px)] **:data-previous:truncate **:data-current:opacity-100 **:data-previous:opacity-100 **:data-current:transition-opacity **:data-previous:transition-opacity"
						data-slot="tooltip-viewport"
					>
						{children}
					</TooltipPrimitive.Viewport>
				</TooltipPrimitive.Popup>
			</TooltipPrimitive.Positioner>
		</TooltipPrimitive.Portal>
	)
}

export { TooltipProvider, Tooltip, TooltipTrigger, TooltipPopup }
