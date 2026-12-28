/**
 * The pages visited in the built-in browser, by day: search them, open one, remove the chosen ones.
 */

import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { type UIEvent, useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserVisit } from '../shared/browser-history.js'
import type { AskHistory } from './browser-address-field.js'
import { GlobeIcon, MoreHorizontalIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { floatingPadding } from './ui/floating.js'
import './browsing-history-dialog.css'

/** `Today`, `Yesterday`, or the day itself. */
export function dayLabel(at: number, now: number): string {
	const day = new Date(at).toDateString()
	if (day === new Date(now).toDateString()) return 'Today'
	const before = new Date(now)
	before.setDate(before.getDate() - 1)
	if (day === before.toDateString()) return 'Yesterday'
	return new Date(at).toLocaleDateString(undefined, {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
		year: new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric',
	})
}

/** The lines in the order they come, under one heading a day. */
export function byDay(visits: readonly BrowserVisit[], now: number) {
	const days: { label: string; visits: BrowserVisit[] }[] = []
	for (const visit of visits) {
		const label = dayLabel(visit.at, now)
		const last = days.at(-1)
		if (last?.label === label) last.visits.push(visit)
		else days.push({ label, visits: [visit] })
	}
	return days
}

export function BrowsingHistoryDialog({
	ask,
	onOpen,
	onClose,
	returnFocus,
}: {
	ask: AskHistory
	/** Opens a page in the built-in browser; absent where no conversation has one to open it in. */
	onOpen: ((address: string) => void) | undefined
	onClose: () => void
	returnFocus?: () => HTMLElement | null
}) {
	const [query, setQuery] = useState('')
	const [visits, setVisits] = useState<BrowserVisit[]>()
	const [total, setTotal] = useState(0)
	const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
	const [failed, setFailed] = useState(false)
	/** Counts the questions, so a late answer does not replace a newer one. */
	const asked = useRef(0)
	const reading = useRef(false)

	const read = useCallback(
		(query: string, offset: number) => {
			const turn = ++asked.current
			reading.current = true
			setFailed(false)
			void ask({ kind: 'list', query, offset })
				.then((answer) => {
					if (turn !== asked.current) return
					reading.current = false
					const next = answer.visits ?? []
					setTotal(answer.total ?? next.length)
					setVisits((now) => (offset ? [...(now ?? []), ...next] : next))
				})
				.catch(() => {
					if (turn !== asked.current) return
					reading.current = false
					setFailed(true)
				})
		},
		[ask],
	)
	useEffect(() => {
		setChosen(new Set())
		read(query, 0)
	}, [query, read])

	const remove = (ids: string[]) => {
		void ask({ kind: 'remove', ids })
			.then(() => {
				setChosen(new Set())
				read(query, 0)
			})
			// What could not be removed stays in the list, and stays chosen.
			.catch(() => undefined)
	}
	const more = (event: UIEvent<HTMLDivElement>) => {
		const list = event.currentTarget
		if (reading.current || !visits || visits.length >= total) return
		if (list.scrollHeight - list.scrollTop - list.clientHeight < 200) read(query, visits.length)
	}
	const open = onOpen
		? (address: string) => {
				onClose()
				onOpen(address)
			}
		: undefined
	const now = Date.now()

	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup history-dialog"
						data-dialog-size="wide"
						finalFocus={returnFocus ? () => returnFocus() ?? true : undefined}
						// The dialog owns the keyboard: the window's shortcuts do not reach behind it.
						onKeyDown={(event) => {
							if (event.ctrlKey || event.metaKey || event.altKey) event.stopPropagation()
						}}
					>
						<Dialog.Title className="dialog-title">Browsing history</Dialog.Title>
						<input
							type="search"
							className="history-search"
							aria-label="Search browsing history"
							placeholder="Search browsing history"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className="history-list" onScroll={more}>
							{failed && (
								<p className="history-note" role="alert">
									The history could not be read.{' '}
									<Button type="button" size="xs" variant="link" onClick={() => read(query, 0)}>
										Try again
									</Button>
								</p>
							)}
							{!failed && visits?.length === 0 && (
								<p className="history-note">
									{query.trim()
										? 'No matching pages.'
										: 'Pages you visit in the built-in browser appear here.'}
								</p>
							)}
							{byDay(visits ?? [], now).map((day) => (
								<section key={day.label}>
									<h3 className="history-day">{day.label}</h3>
									<ul>
										{day.visits.map((visit) => (
											<li key={visit.id} className="history-row">
												<input
													type="checkbox"
													aria-label={`Select ${visit.title}`}
													checked={chosen.has(visit.id)}
													onChange={(event) => {
														const { checked } = event.target
														setChosen((now) => {
															const next = new Set(now)
															if (checked) next.add(visit.id)
															else next.delete(visit.id)
															return next
														})
													}}
												/>
												<button
													type="button"
													className="history-open"
													title={visit.url}
													disabled={!open}
													onClick={() => open?.(visit.url)}
												>
													<GlobeIcon aria-hidden="true" />
													<span className="history-title">{visit.title}</span>
													<span className="history-host">{visit.host}</span>
												</button>
												<time className="history-time" dateTime={new Date(visit.at).toISOString()}>
													{new Date(visit.at).toLocaleTimeString(undefined, {
														hour: '2-digit',
														minute: '2-digit',
													})}
												</time>
												<Menu.Root>
													<Menu.Trigger
														render={
															<Button
																type="button"
																size="icon-xs"
																variant="ghost-muted"
																aria-label={`Actions for ${visit.title}`}
															/>
														}
													>
														<MoreHorizontalIcon aria-hidden="true" />
													</Menu.Trigger>
													<Menu.Portal>
														<Menu.Positioner
															align="end"
															sideOffset={MENU_OFFSET}
															collisionPadding={floatingPadding(8)}
															className="conversation-actions-positioner history-actions"
														>
															<Menu.Popup className="conversation-actions-popup">
																{open && (
																	<Menu.Item
																		className="conversation-actions-item"
																		onClick={() => open(visit.url)}
																	>
																		Open page
																	</Menu.Item>
																)}
																<Menu.Item
																	className="conversation-actions-item"
																	onClick={() => remove([visit.id])}
																>
																	Remove from history
																</Menu.Item>
															</Menu.Popup>
														</Menu.Positioner>
													</Menu.Portal>
												</Menu.Root>
											</li>
										))}
									</ul>
								</section>
							))}
						</div>
						<div className="dialog-actions">
							{chosen.size > 0 && (
								<Button type="button" variant="secondary" onClick={() => remove([...chosen])}>
									Remove selected
								</Button>
							)}
							<Dialog.Close render={<Button type="button" variant="secondary" />}>
								Close
							</Dialog.Close>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
