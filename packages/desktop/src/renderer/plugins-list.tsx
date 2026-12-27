import { Menu } from '@base-ui/react/menu'
import { type ComponentType, type ReactNode, type SVGProps, useState } from 'react'
import {
	type AddMenuModel,
	Chip,
	type MenuEntry,
	MenuPopup,
	MoreMenu,
	Tile,
} from './customize-parts.js'
import {
	ArrowRightIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	FileIcon,
	FilterIcon,
	PlugIcon,
	PuzzleIcon,
	SearchIcon,
	XIcon,
} from './icons.js'
import { CheckIcon } from './icons.js'
import {
	BADGE_WORDS,
	KIND_LABEL,
	type OfferCard,
	PLUGIN_FILTERS,
	type PluginBadge,
	type PluginFilter,
	type PluginRow,
	badgeSaidByOrigin,
	includedLine,
	kindWord,
	shipsSubtitle,
} from './plugins-view-model.js'
import { Button } from './ui/button.js'
import './plugins-list.css'

/** The pieces the Plugins page and Settings, Plugins are drawn from: the toolbar, a row, a card and a section. */

/** The words of each badge a person can filter on; Off first, as the row says it. */
const BADGE_CHOICES: readonly PluginBadge[] = [
	'installed-locally',
	'built-in',
	'disabled',
	'update-available',
	'needs-approval',
	'failed',
	'needs-setup',
]

/** The page title with its ⋯ menu at the far end of the same line. */
export function PluginsPageHead({ title, menu }: { title: string; menu: readonly MenuEntry[] }) {
	return (
		<div className="plugins-page-head">
			<h1 className="customize-title">{title}</h1>
			{menu.length > 0 && <MoreMenu label="More" items={menu} className="plugins-page-more" />}
		</div>
	)
}

export function PluginsToolbar({
	query,
	onQuery,
	filter,
	onFilter,
	badge,
	onBadge,
	add,
	placeholder,
	searchLabel,
}: {
	query: string
	onQuery: (query: string) => void
	filter: PluginFilter
	onFilter: (filter: PluginFilter) => void
	badge?: PluginBadge
	onBadge: (badge: PluginBadge | undefined) => void
	add?: AddMenuModel
	placeholder: string
	searchLabel: string
}) {
	const filterEntries: MenuEntry[] = BADGE_CHOICES.map((id) => ({
		label: BADGE_WORDS[id],
		checked: badge === id,
		onSelect: () => onBadge(badge === id ? undefined : id),
	}))
	return (
		<div className="plugins-toolbar">
			<div className="customize-search plugins-search">
				<SearchIcon aria-hidden="true" />
				<input
					type="search"
					aria-label={searchLabel}
					placeholder={placeholder}
					value={query}
					onChange={(event) => onQuery(event.target.value)}
				/>
				{query && (
					<button
						type="button"
						className="customize-search-clear"
						aria-label="Clear search"
						onClick={() => onQuery('')}
					>
						<XIcon />
					</button>
				)}
			</div>
			<fieldset className="customize-tabs plugins-chips" aria-label="Show">
				{PLUGIN_FILTERS.map((item) => (
					<button
						key={item.id}
						type="button"
						className="customize-tab"
						data-active={filter === item.id || undefined}
						aria-pressed={filter === item.id}
						onClick={() => onFilter(item.id)}
					>
						{item.label}
					</button>
				))}
			</fieldset>
			<Menu.Root>
				<Menu.Trigger
					render={
						<Button
							variant="ghost-muted"
							size="icon-sm"
							className="customize-sort"
							aria-label={badge ? `Filter, ${BADGE_WORDS[badge]}` : 'Filter'}
						/>
					}
				>
					<FilterIcon />
				</Menu.Trigger>
				<MenuPopup label="Filter" items={filterEntries} />
			</Menu.Root>
			{add && add.items.length > 0 && (
				<Menu.Root>
					<Menu.Trigger render={<button type="button" className="customize-add" />}>
						Add
						<ChevronDownIcon aria-hidden="true" />
					</Menu.Trigger>
					<MenuPopup label="Add" items={add.items} />
				</Menu.Root>
			)}
		</div>
	)
}

const tileFor = (row: PluginRow) =>
	row.kind === 'connector' ? PlugIcon : row.kind === 'skill' ? FileIcon : PuzzleIcon

/**
 * One row: the tile, the name with its badge, what it ships, a menu, and a chevron that opens the
 * "Included" line. The name opens the details.
 */
export function PluginItem({
	row,
	onOpen,
	menu,
	onUpdate,
	connect,
	expandable = true,
	showKind = false,
	onOpenIncluded,
}: {
	row: PluginRow
	onOpen: (row: PluginRow) => void
	menu: readonly MenuEntry[]
	/** Given when an update is waiting and can be taken from the row. */
	onUpdate?: (row: PluginRow) => void
	/** A sign-in started from the row, or the cancelling of the one that is waiting. */
	connect?: {
		label: 'Connect' | 'Cancel sign-in'
		disabled: boolean
		onClick: () => void
	}
	expandable?: boolean
	/** Draw the kind of the row as a small tag: on every row under All, and on an extension under any chip. */
	showKind?: boolean
	/** Opens what an included item is, where it has a screen of its own (an extension). */
	onOpenIncluded?: (extensionId: string) => void
}) {
	const [open, setOpen] = useState(false)
	const line = includedLine(row)
	const rowBadge = row.status ? (
		<Chip>{row.status}</Chip>
	) : row.badge ? (
		!badgeSaidByOrigin(row) && (
			<Chip tone={row.badge === 'disabled' ? 'off' : undefined} title={row.note}>
				{row.signIn && row.badge === 'failed' ? 'Needs sign-in' : BADGE_WORDS[row.badge]}
			</Chip>
		)
	) : (
		row.connection && <Chip title={row.note}>{row.connection}</Chip>
	)
	return (
		<li
			className="plugins-item"
			data-off={!row.enabled || undefined}
			data-kind={row.kind}
			data-row={row.key}
		>
			<div className="plugins-item-head">
				<button
					type="button"
					className="plugins-item-main"
					aria-label={`Open ${row.name}`}
					aria-describedby={`plugins-item-about-${row.key}`}
					onClick={() => onOpen(row)}
				>
					<Tile icon={tileFor(row)} />
					<span className="customize-row-copy">
						<span className="customize-row-title">
							<span className="customize-name" title={row.name}>
								{row.name}
							</span>
						</span>
						<span className="customize-row-sub" id={`plugins-item-about-${row.key}`}>
							{(showKind || row.kind === 'extension') && (
								<span className="plugins-item-badge">
									<Chip tone="kind">{kindWord(row)}</Chip>
								</span>
							)}
							{rowBadge && <span className="plugins-item-badge">{rowBadge}</span>}
							{/* Read with the row by a screen reader, which the badge's tooltip is not. */}
							{failedConnector(row) && row.note && <span className="sr-only">{row.note}</span>}
							{/* A brand pack's "verified by Namzu" must not be rewritten to the pack's own name. */}
							<span className="plugins-item-source" data-brand-skip={row.brand ? true : undefined}>
								{rowSubtitle(row, showKind || row.kind === 'extension')}
							</span>
						</span>
					</span>
				</button>
				{onUpdate && row.badge === 'update-available' && (
					<Button
						variant="outline"
						size="sm"
						aria-label={`Update ${row.name}`}
						onClick={() => onUpdate(row)}
					>
						Update
					</Button>
				)}
				{connect && (
					<Button
						variant="outline"
						size="sm"
						aria-label={
							connect.label === 'Connect' ? `Connect ${row.name}` : `Cancel sign-in to ${row.name}`
						}
						disabled={connect.disabled}
						onClick={connect.onClick}
					>
						{connect.label}
					</Button>
				)}
				{menu.length > 0 && <MoreMenu label={`Actions for ${row.name}`} items={menu} />}
			</div>
			{expandable && line && (
				<div className="plugins-included">
					<button
						type="button"
						className="plugins-included-toggle"
						aria-expanded={open}
						aria-label={`${open ? 'Hide' : 'Show'} what ${row.name} includes`}
						onClick={() => setOpen(!open)}
					>
						<ChevronRightIcon aria-hidden="true" data-open={open || undefined} />
						<span className="plugins-included-line">
							<span className="plugins-included-head">Included:</span>
							{line.slice('Included:'.length)}
						</span>
					</button>
					{open && (
						<ul className="plugins-included-list" aria-label={`Included in ${row.name}`}>
							{row.included.map((item) => (
								<li key={`${item.kind}:${item.extensionId ?? item.name}`}>
									{item.extensionId && onOpenIncluded ? (
										<button
											type="button"
											className="plugins-included-open"
											aria-label={`Open the extension ${item.name}`}
											onClick={() => onOpenIncluded(item.extensionId as string)}
										>
											{item.name}
										</button>
									) : (
										<span>{item.name}</span>
									)}
									<span className="customize-muted">{KIND_LABEL[item.kind]}</span>
								</li>
							))}
						</ul>
					)}
				</div>
			)}
		</li>
	)
}

/** A card of the page's two-column grids: what a marketplace offers, or a built-in or often-used skill. */
export function PluginCard({
	name,
	description,
	source,
	letter,
	icon = PuzzleIcon,
	onClick,
	action,
}: {
	name: string
	description: string
	source: string
	letter?: boolean
	icon?: ComponentType<SVGProps<SVGSVGElement>>
	onClick: () => void
	action?: ReactNode
}) {
	return (
		<li className="plugins-card">
			<button
				type="button"
				className="plugins-card-main"
				aria-label={`Open ${name}`}
				onClick={onClick}
			>
				{letter ? (
					<span className="customize-tile" data-letter aria-hidden="true">
						{name.slice(0, 1).toUpperCase()}
					</span>
				) : (
					<Tile icon={icon} />
				)}
				<span className="customize-card-copy">
					<span className="customize-name" title={name}>
						{name}
					</span>
					<span className="customize-card-text">{description}</span>
					<span className="customize-card-from">{source}</span>
				</span>
			</button>
			{action}
		</li>
	)
}

export const iconOfRow = tileFor

/** What the second line of a row says: "what it ships · by whom", and for a skill or connector what it does too. */
const rowSubtitle = (row: PluginRow, kindShown: boolean): string => {
	const sub = shipsSubtitle(row, !kindShown)
	const head = row.kind !== 'plugin' && row.description ? `${sub} · ${row.description}` : sub
	// Why a row failed or needs setup is written, not only a tooltip a keyboard cannot reach. A failed
	// connector's row says only its state: the reason is its badge's, and is written on its page.
	return row.note &&
		(row.badge === 'failed' || row.badge === 'needs-setup') &&
		!failedConnector(row)
		? `${head} · ${row.note}`
		: head
}

const failedConnector = (row: PluginRow): boolean =>
	row.kind === 'connector' && row.badge === 'failed'

export function offerSource(offer: OfferCard): string {
	return `Plugin · ${offer.marketplace}${offer.plugin.version ? ` · ${offer.plugin.version}` : ''}`
}

/** A titled section with a Show all link; with `all` set the link is gone, the page has a Back link instead. */
export function PluginsSection({
	id,
	title,
	count,
	onShowAll,
	children,
}: {
	id: string
	title: string
	count: number
	/** Absent when everything is already drawn. */
	onShowAll?: () => void
	children: ReactNode
}) {
	return (
		<section
			className="plugins-section"
			aria-labelledby={`plugins-section-${id}`}
			data-section={id}
		>
			<div className="plugins-section-head">
				<h2 id={`plugins-section-${id}`} className="customize-group-heading">
					{title}
				</h2>
				{onShowAll && count > 0 && (
					<button type="button" className="plugins-show-all" onClick={onShowAll}>
						Show all
						<ArrowRightIcon aria-hidden="true" />
					</button>
				)}
			</div>
			{children}
		</section>
	)
}

export { CheckIcon }
