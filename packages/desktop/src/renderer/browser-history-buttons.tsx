/**
 * Back and Forward. A click takes one step; holding the button, dragging down from it, a right
 * click or the menu key lists the pages that way, and the chosen one is gone to.
 */

import { Menu } from '@base-ui/react/menu'
import {
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from 'react'
import type { BrowserHistoryItem, BrowserTabView } from '../shared/browser-pane.js'
import { unlessAnotherMenu } from './context-menu-rules.js'
import { GlobeIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { floatingPadding } from './ui/floating.js'

/** How long a button is held before the list opens, and how far a drag down opens it at once. */
const HOLD_MS = 500
const DRAG_PX = 8

export function HistoryButton({
	direction,
	tab,
	onStep,
	list,
	onJump,
	children,
}: {
	direction: 'back' | 'forward'
	tab: BrowserTabView | undefined
	onStep: () => void
	/** The pages that way; absent where the pane cannot say. */
	list:
		| ((tabId: string, direction: 'back' | 'forward') => Promise<BrowserHistoryItem[]>)
		| undefined
	onJump: (tabId: string, index: number) => void
	children: ReactNode
}) {
	const label = direction === 'back' ? 'Back' : 'Forward'
	const able = Boolean(direction === 'back' ? tab?.canGoBack : tab?.canGoForward)
	const button = useRef<HTMLButtonElement>(null)
	const [menu, setMenu] = useState<{ tabId: string; items: BrowserHistoryItem[] }>()
	/** Takes down what watches a press that is still going on. */
	const watching = useRef<() => void>(undefined)
	/** Set when a press opened the list: the click that ends the same press steps nowhere. */
	const opened = useRef(false)
	const wanted = useRef<string>(undefined)
	const release = () => {
		watching.current?.()
		watching.current = undefined
	}
	useEffect(() => () => watching.current?.(), [])
	const tabId = tab?.id
	// Another tab's list is not this one's, and a press begun on it is over.
	useEffect(() => {
		watching.current?.()
		watching.current = undefined
		wanted.current = tabId
		setMenu(undefined)
	}, [tabId])
	const open = () => {
		release()
		if (!able || !tabId || !list) return
		wanted.current = tabId
		void list(tabId, direction)
			.then((items) => {
				if (wanted.current === tabId && items.length) setMenu({ tabId, items })
			})
			.catch(() => undefined)
	}
	const down = (event: PointerEvent) => {
		opened.current = false
		release()
		if (event.button !== 0 || !able || !list) return
		const from = event.clientY
		const held = () => {
			opened.current = true
			open()
		}
		const timer = setTimeout(held, HOLD_MS)
		// Watched on the window: a drag leaves the button, and so may the release.
		const move = (moved: globalThis.PointerEvent) => {
			if (moved.clientY - from >= DRAG_PX) held()
		}
		const end = () => release()
		window.addEventListener('pointermove', move)
		window.addEventListener('pointerup', end)
		window.addEventListener('pointercancel', end)
		watching.current = () => {
			clearTimeout(timer)
			window.removeEventListener('pointermove', move)
			window.removeEventListener('pointerup', end)
			window.removeEventListener('pointercancel', end)
		}
	}
	const key = (event: KeyboardEvent) => {
		// A key is a new ask: nothing of an earlier press is left to swallow.
		opened.current = false
		if (
			event.key !== 'ArrowDown' &&
			event.key !== 'ContextMenu' &&
			!(event.key === 'F10' && event.shiftKey)
		)
			return
		event.preventDefault()
		open()
	}
	return (
		<>
			<Button
				ref={button}
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label={label}
				aria-haspopup={list ? 'menu' : undefined}
				aria-expanded={menu ? true : undefined}
				title={label}
				disabled={!able}
				onPointerDown={down}
				onContextMenu={(event) => {
					event.preventDefault()
					open()
				}}
				onKeyDown={key}
				onClick={(event) => {
					release()
					const pressed = opened.current
					opened.current = false
					// A click from a key carries no count and is never the end of a held press.
					if (!pressed || event.detail === 0) onStep()
				}}
			>
				{children}
			</Button>
			<Menu.Root open={menu !== undefined} onOpenChange={(next) => !next && setMenu(undefined)}>
				<Menu.Portal>
					<Menu.Positioner
						anchor={button}
						align="start"
						side="bottom"
						sideOffset={MENU_OFFSET}
						collisionPadding={floatingPadding(8)}
						className="conversation-actions-positioner"
					>
						<Menu.Popup
							className="conversation-actions-popup browser-history-menu"
							aria-label={`${label} history`}
							finalFocus={unlessAnotherMenu(button)}
							data-browser-keys
						>
							{menu?.items.map((item) => (
								<Menu.Item
									key={item.index}
									className="conversation-actions-item"
									title={item.address}
									onClick={() => onJump(menu.tabId, item.index)}
								>
									{item.favicon ? (
										<img className="browser-favicon" src={item.favicon} alt="" draggable={false} />
									) : (
										<GlobeIcon aria-hidden="true" />
									)}
									<span className="conversation-actions-label">{item.title}</span>
								</Menu.Item>
							))}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</>
	)
}
