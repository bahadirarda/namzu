import { Menu } from '@base-ui/react/menu'
import { Tabs } from '@base-ui/react/tabs'
import { type ComponentType, type ReactNode, type SVGProps, useEffect, useRef } from 'react'
import { CheckIcon, MoreHorizontalIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'

/** The small pieces the Customize page is drawn from: menus, chips, tiles and the header row. */

export interface MenuEntry {
	label: string
	onSelect: () => void
	icon?: ComponentType<SVGProps<SVGSVGElement>>
	disabled?: boolean
	title?: string
	checked?: boolean
	/** Drawn in the danger colour: it takes something away. */
	danger?: boolean
}

function MenuItems({ items }: { items: readonly MenuEntry[] }) {
	return (
		<>
			{items.map((item) => (
				<Menu.Item
					key={item.label}
					className="menu-item"
					data-danger={item.danger || undefined}
					disabled={item.disabled}
					title={item.title}
					onClick={item.onSelect}
				>
					{item.icon && <item.icon aria-hidden="true" />}
					<span>{item.label}</span>
					{item.checked && (
						<span className="menu-check" aria-hidden="true">
							<CheckIcon />
						</span>
					)}
				</Menu.Item>
			))}
		</>
	)
}

export function MenuPopup({
	label,
	items,
	align = 'end',
}: { label: string; items: readonly MenuEntry[]; align?: 'start' | 'end' }) {
	return (
		<Menu.Portal>
			<Menu.Positioner
				collisionPadding={FLOATING_PADDING}
				className="z-(--z-popover) outline-none"
				align={align}
				sideOffset={MENU_OFFSET}
			>
				<Menu.Popup aria-label={label} className="menu-popup">
					<MenuItems items={items} />
				</Menu.Popup>
			</Menu.Positioner>
		</Menu.Portal>
	)
}

/** One button's menu in named parts, for a button that holds more than one choice. */
export function GroupedMenuPopup({
	label,
	groups,
}: { label: string; groups: readonly { label: string; items: readonly MenuEntry[] }[] }) {
	return (
		<Menu.Portal>
			<Menu.Positioner
				collisionPadding={FLOATING_PADDING}
				className="z-(--z-popover) outline-none"
				align="end"
				sideOffset={MENU_OFFSET}
			>
				<Menu.Popup aria-label={label} className="menu-popup">
					{groups.map((group) => (
						<Menu.Group key={group.label}>
							<Menu.GroupLabel className="menu-caption">{group.label}</Menu.GroupLabel>
							{/* One of each group is chosen, and is said to be. */}
							{/* By place, not by name: two projects may share one. */}
							<Menu.RadioGroup value={group.items.findIndex((item) => item.checked)}>
								{group.items.map((item, at) => (
									<Menu.RadioItem
										// biome-ignore lint/suspicious/noArrayIndexKey: the choices do not move while the menu is open.
										key={at}
										value={at}
										className="menu-item"
										closeOnClick
										onClick={item.onSelect}
									>
										<span>{item.label}</span>
										{item.checked && (
											<span className="menu-check" aria-hidden="true">
												<CheckIcon />
											</span>
										)}
									</Menu.RadioItem>
								))}
							</Menu.RadioGroup>
						</Menu.Group>
					))}
				</Menu.Popup>
			</Menu.Positioner>
		</Menu.Portal>
	)
}

/** The ⋯ button of a row or a header, with its menu. */
export function MoreMenu({
	label,
	items,
	className,
}: { label: string; items: readonly MenuEntry[]; className?: string }) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<Button
						variant="ghost-muted"
						size="icon-sm"
						className={`customize-more ${className ?? ''}`}
						aria-label={label}
					/>
				}
			>
				<MoreHorizontalIcon />
			</Menu.Trigger>
			<MenuPopup label={label} items={items} />
		</Menu.Root>
	)
}

export function Chip({
	children,
	tone,
	title,
}: { children: ReactNode; tone?: 'off' | 'kind'; title?: string }) {
	return (
		<span className="customize-chip" data-tone={tone} title={title}>
			{children}
		</span>
	)
}

export function Tile({
	icon: Icon,
	size = 36,
}: { icon: ComponentType<SVGProps<SVGSVGElement>>; size?: 36 | 44 }) {
	return (
		<span className="customize-tile" data-size={size} aria-hidden="true">
			<Icon />
		</span>
	)
}

export function CountChip({ count }: { count: number }) {
	return <span className="customize-count">{count}</span>
}

export function GroupHeading({ title, count }: { title: string; count: number }) {
	return (
		<h2 className="customize-group-heading">
			{title}
			<CountChip count={count} />
		</h2>
	)
}

export interface AddMenuModel {
	items: readonly MenuEntry[]
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
	return (
		<div className="customize-empty">
			<p>{children}</p>
			{action}
		</div>
	)
}

/** A detail page's frame: the back link, the header and its actions, then the tabs. */
export function DetailFrame({
	backLabel,
	onBack,
	tile,
	title,
	subtitle,
	actions,
	note,
	onEscape,
	children,
}: {
	backLabel: string
	onBack: () => void
	tile: ReactNode
	title: string
	subtitle: string
	actions?: ReactNode
	note?: ReactNode
	onEscape?: () => void
	children: ReactNode
}) {
	const back = useRef(onEscape ?? onBack)
	back.current = onEscape ?? onBack
	// Escape goes back from anywhere on the page, unless a menu or a dialog is open and takes it first.
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
			const target = event.target instanceof Element ? event.target : undefined
			if (target?.closest('[role="dialog"], [role="menu"], [data-slot="popover-popup"]')) return
			if (document.querySelector('[role="menu"], [role="dialog"]')) return
			event.preventDefault()
			back.current()
		}
		document.addEventListener('keydown', key)
		return () => document.removeEventListener('keydown', key)
	}, [])
	return (
		<section className="customize-detail" aria-label={`${title} details`}>
			<button type="button" className="customize-back" onClick={onBack}>
				<span aria-hidden="true">←</span>
				{backLabel}
			</button>
			<header className="customize-detail-header">
				{tile}
				<div className="customize-detail-copy">
					<h2>{title}</h2>
					<p>{subtitle}</p>
				</div>
				{actions && <div className="customize-detail-actions">{actions}</div>}
			</header>
			{note && <p className="customize-detail-note">{note}</p>}
			{children}
		</section>
	)
}

export function DetailTabs<T extends string>({
	onChange,
	tabs,
	label,
}: {
	onChange: (value: T) => void
	tabs: readonly { id: T; label: string; count?: number }[]
	label: string
}) {
	return (
		<Tabs.List className="customize-detail-tabs" aria-label={label}>
			{tabs.map((item) => (
				<Tabs.Tab
					key={item.id}
					value={item.id}
					className="customize-detail-tab"
					onClick={() => onChange(item.id)}
				>
					{item.label}
					{item.count !== undefined && (
						<span className="customize-detail-tab-count"> · {item.count}</span>
					)}
				</Tabs.Tab>
			))}
		</Tabs.List>
	)
}
