import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { createContext, useCallback, useContext, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { cn } from '../lib/utils.js'

const TooltipProvider = TooltipPrimitive.Provider

/** Whether the pointer has really moved over this tooltip's trigger since it came in. */
const PointerMovedContext = createContext<{ current: boolean } | null>(null)

/**
 * A tooltip opens when the person points at it (the pointer moved over the trigger) or when the
 * trigger takes keyboard focus. A trigger that appears under a resting pointer, a layout that moves
 * under it, and focus put there by code are not asking for one: the browser still reports them as
 * a mouse enter, so a mere enter does not open it.
 */
function Tooltip(props: TooltipPrimitive.Root.Props) {
	const moved = useRef(false)
	const { onOpenChange } = props
	const guarded = useCallback(
		(open: boolean, details: TooltipPrimitive.Root.ChangeEventDetails) => {
			if (open && details.reason === 'trigger-hover' && !moved.current) {
				details.cancel()
				return
			}
			if (open && details.reason === 'trigger-focus' && !focusVisible(details.trigger)) {
				details.cancel()
				return
			}
			onOpenChange?.(open, details)
		},
		[onOpenChange],
	)
	return (
		<PointerMovedContext.Provider value={moved}>
			<TooltipPrimitive.Root {...props} onOpenChange={guarded} />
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
	const moved = useContext(PointerMovedContext)
	return (
		<TooltipPrimitive.Trigger
			data-slot="tooltip-trigger"
			{...props}
			onPointerMove={(event: ReactPointerEvent<HTMLElement>) => {
				// A pointer nobody moved reports no movement, which is what a layout shifting under it looks like.
				if (moved && (event.movementX !== 0 || event.movementY !== 0)) moved.current = true
				;(onPointerMove as ((e: ReactPointerEvent<HTMLElement>) => void) | undefined)?.(event)
			}}
			onPointerLeave={(event: ReactPointerEvent<HTMLElement>) => {
				if (moved) moved.current = false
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
	children,
	...props
}: TooltipPrimitive.Popup.Props & {
	align?: TooltipPrimitive.Positioner.Props['align']
	side?: TooltipPrimitive.Positioner.Props['side']
	sideOffset?: TooltipPrimitive.Positioner.Props['sideOffset']
	/** `code` renders monospace content that breaks anywhere, for paths and commands. */
	variant?: 'default' | 'glass' | 'code'
	anchor?: TooltipPrimitive.Positioner.Props['anchor']
}) {
	return (
		<TooltipPrimitive.Portal>
			<TooltipPrimitive.Positioner
				align={align}
				anchor={anchor}
				className="pointer-events-none z-(--z-tooltip) h-(--positioner-height) w-(--positioner-width) max-w-(--available-width) transition-[top,left,right,bottom,transform] data-instant:transition-none"
				data-slot="tooltip-positioner"
				side={side}
				sideOffset={sideOffset}
			>
				<TooltipPrimitive.Popup
					className={cn(
						'relative flex h-(--popup-height,auto) w-(--popup-width,auto) origin-(--transform-origin) text-balance rounded-md text-popover-foreground text-xs transition-[width,height,scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]',
						variant === 'glass'
							? 'dropdown-glass shadow-[var(--shadow-popover)] before:hidden'
							: 'border bg-popover not-dark:bg-clip-padding shadow-md/5',
						// One wrap width for prose; code dumps get more room and break anywhere.
						variant === 'code'
							? 'max-w-120 wrap-anywhere text-left font-mono text-xs'
							: 'max-w-80 wrap-anywhere whitespace-normal',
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
