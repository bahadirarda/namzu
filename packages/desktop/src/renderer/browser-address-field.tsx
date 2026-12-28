/**
 * The address bar. While something is typed into it, pages visited before are offered under it and
 * the first one completes the words in place; each can be removed for good.
 */

import {
	type ChangeEvent,
	type KeyboardEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import {
	type BrowserHistoryAnswer,
	type BrowserHistoryRequest,
	type BrowserSuggestion,
	bareAddress,
} from '../shared/browser-history.js'
import type { BrowserPaneRequest, BrowserTabView } from '../shared/browser-pane.js'
import { GlobeIcon, XIcon } from './icons.js'

export type AskHistory = (request: BrowserHistoryRequest) => Promise<BrowserHistoryAnswer>

interface Typing {
	/** What is being typed belongs to the tab it was typed for. */
	tabId: string | undefined
	text: string
	rows: BrowserSuggestion[]
	/** The row the arrows stand on; -1, the typed words themselves. */
	at: number
	/** The rest of the first row's address, shown selected after the typed words. */
	rest: string
}

/** The rest of an address that starts with what was typed, or nothing. */
export function completion(text: string, rows: readonly BrowserSuggestion[]): string {
	const first = rows[0]
	if (!first || !text) return ''
	// A slash already typed stays typed: only what nobody types is left off.
	const typed = bareAddress(text)
	if (!typed) return ''
	const slash = typed.indexOf('/')
	const host = slash < 0 ? typed.length : slash
	const start = first.address.slice(0, typed.length)
	// A host is the same in any case of letters; what follows it is not.
	if (start.length < typed.length || start.slice(host) !== typed.slice(host)) return ''
	if (start.slice(0, host).toLowerCase() !== typed.slice(0, host).toLowerCase()) return ''
	return first.address.slice(typed.length)
}

export function AddressField({
	tab,
	act,
	history,
}: {
	tab: BrowserTabView | undefined
	act: ((request: BrowserPaneRequest) => void) | undefined
	/** Absent where the app keeps no browsing history. */
	history: AskHistory | undefined
}) {
	const input = useRef<HTMLInputElement>(null)
	const list = useId()
	const [state, setState] = useState<Typing>()
	const typing = state && state.tabId === tab?.id ? state : undefined
	const chosen = typing && typing.at >= 0 ? typing.rows[typing.at] : undefined
	const value = chosen ? chosen.address : typing ? typing.text + typing.rest : (tab?.address ?? '')
	const open = Boolean(typing?.rows.length)
	/** Counts the questions, so a late answer does not land on what is typed now. */
	const asked = useRef(0)
	const composing = useRef(false)

	useLayoutEffect(() => {
		const field = input.current
		if (!field || !typing?.rest || chosen || document.activeElement !== field) return
		field.setSelectionRange(typing.text.length, field.value.length)
	}, [typing?.text, typing?.rest, chosen])

	const close = () => {
		asked.current++
		setState(undefined)
	}
	const suggest = (tabId: string | undefined, text: string, complete: boolean) => {
		if (!history) return
		const ask = ++asked.current
		void history({ kind: 'suggest', query: text })
			.then(({ suggestions = [] }) => {
				if (ask !== asked.current) return
				setState((now) =>
					now && now.tabId === tabId && now.text === text
						? {
								...now,
								rows: suggestions,
								at: -1,
								rest: complete ? completion(text, suggestions) : '',
							}
						: now,
				)
			})
			.catch(() => undefined)
	}
	const change = (event: ChangeEvent<HTMLInputElement>) => {
		const text = event.target.value
		const kind = (event.nativeEvent as InputEvent).inputType ?? ''
		setState((now) => ({
			tabId: tab?.id,
			text,
			rows: now?.tabId === tab?.id ? (now?.rows ?? []) : [],
			at: -1,
			rest: '',
		}))
		// Words are completed as they are added, never while they are taken away or being composed.
		// Only words typed at the end are completed: a pasted or dropped address is left as it is.
		const typed = kind === 'insertText' && event.target.selectionStart === text.length
		suggest(tab?.id, text, typed && !composing.current)
	}
	const go = (address: string) => {
		if (address.trim()) act?.({ kind: 'go', address })
		close()
		input.current?.blur()
	}
	const move = (step: 1 | -1) =>
		setState((now) => {
			if (!now?.rows.length) return now
			const count = now.rows.length + 1
			return { ...now, rest: '', at: ((now.at + 1 + step + count) % count) - 1 }
		})
	const keys = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.nativeEvent.isComposing) return
		if (event.key === 'Escape') {
			// The window's own Escape would answer a waiting question or stop the reply.
			event.preventDefault()
			event.stopPropagation()
			// The first press closes the list and leaves the words; the next one gives the field up.
			if (open) {
				asked.current++
				setState((now) => now && { ...now, rows: [], at: -1, rest: '' })
				return
			}
			close()
			event.currentTarget.blur()
		} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			if (!open) return
			event.preventDefault()
			move(event.key === 'ArrowDown' ? 1 : -1)
		} else if (event.key === 'Enter' && typing) {
			event.preventDefault()
			// A completed or chosen address goes to the page it names, with its scheme.
			const row = chosen ?? (typing.rest ? typing.rows[0] : undefined)
			go(row ? row.url : typing.text)
		}
	}
	const forget = (row: BrowserSuggestion) => {
		if (!history || !typing) return
		const { tabId, text } = typing
		setState({ ...typing, rows: typing.rows.filter((other) => other !== row), at: -1, rest: '' })
		const since = asked.current
		void history({ kind: 'forget', url: row.url })
			// One that could not be removed is offered again.
			.catch(() => undefined)
			// More typed meanwhile has asked for itself.
			.then(() => {
				if (asked.current === since) suggest(tabId, text, false)
			})
	}
	return (
		<div className="browser-address-field">
			<input
				ref={input}
				className="browser-address"
				type="text"
				role="combobox"
				spellCheck={false}
				aria-label="Address"
				aria-autocomplete="both"
				aria-expanded={open}
				aria-controls={open ? list : undefined}
				aria-activedescendant={chosen ? `${list}-${typing?.at}` : undefined}
				placeholder="Type a web address"
				value={value}
				title={tab?.address}
				disabled={!act}
				onChange={change}
				onCompositionStart={() => {
					composing.current = true
				}}
				onCompositionEnd={() => {
					composing.current = false
				}}
				onFocus={(event) => event.currentTarget.select()}
				onBlur={close}
				onKeyDown={keys}
			/>
			{open && (
				// biome-ignore lint/a11y/useFocusableInteractive: the field keeps the focus and moves through it.
				// biome-ignore lint/a11y/useSemanticElements: a list under a text field has no native element.
				<div id={list} className="browser-suggestions" role="listbox" aria-label="Visited pages">
					{typing?.rows.map((row, index) => (
						// biome-ignore lint/a11y/useFocusableInteractive: the field keeps the focus and names the row.
						<div
							key={row.url}
							id={`${list}-${index}`}
							className="browser-suggestion"
							// biome-ignore lint/a11y/useSemanticElements: a row of the list under the field.
							role="option"
							aria-selected={typing.at === index}
							title={row.url}
						>
							<button
								type="button"
								className="browser-suggestion-open"
								tabIndex={-1}
								// Pressing a row must not take the focus, which closes the list.
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => go(row.url)}
							>
								<GlobeIcon aria-hidden="true" />
								<span className="browser-suggestion-title">{row.title || row.address}</span>
								<span className="browser-suggestion-address">{row.address}</span>
							</button>
							<button
								type="button"
								className="browser-suggestion-remove"
								tabIndex={-1}
								aria-label={`Remove ${row.title || row.address} from history`}
								title="Remove from history"
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => forget(row)}
							>
								<XIcon aria-hidden="true" />
							</button>
						</div>
					))}
				</div>
			)}
		</div>
	)
}
