import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { BrowserPaneRequest, BrowserTabView } from '../shared/browser-pane.js'
import { copyPlainText } from './copy-button.js'
import {
	type ServerCard,
	failureLine,
	failureSentence,
	serverBack,
	serverCard,
} from './dev-server-model.js'
import { CheckIcon, CopyIcon, LoaderCircleIcon, ServerIcon, TriangleAlertIcon } from './icons.js'
import { plainTerminalText } from './tool-output.js'
import { Button } from './ui/button.js'
import type { PaneServers } from './use-dev-servers.js'
import './dev-servers.css'

/** How long the check mark stands after a copy. */
const COPIED_MS = 1500

export interface DevServerCardProps {
	card: ServerCard
	/** Runs the server again, by the same rules as the first time. */
	onRetry: () => void
	/** Hands the start to the conversation; absent where it cannot take a message now. */
	onAsk?: (() => void) | undefined
	/** That was done already for this failure. */
	asked: boolean
	/** Puts the card away; absent where there is no page under it to go back from. */
	onShowStart?: (() => void) | undefined
	readOutput: () => Promise<string | undefined>
}

/** Takes the focus when the card arrives, unless the person is typing or working elsewhere. */
function arrive(button: HTMLButtonElement | null) {
	if (!button) return
	const at = button.ownerDocument.activeElement
	const here = at?.closest('[data-browser-pane]')
	if (at === button.ownerDocument.body || (here && !at?.matches('input, textarea')))
		button.focus({ preventScroll: true })
}

function ShowStartPage({ onClick }: { onClick: () => void }) {
	return (
		<Button type="button" variant="ghost" onClick={onClick}>
			Show start page
		</Button>
	)
}

/** The telling line of a failure, with the whole output behind its copy button. */
function ErrorLine({
	line,
	readOutput,
}: {
	line: string
	readOutput: () => Promise<string | undefined>
}) {
	const [copied, setCopied] = useState(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	useEffect(() => {
		if (!copied) return
		const timer = setTimeout(() => setCopied(false), COPIED_MS)
		return () => clearTimeout(timer)
	}, [copied])
	const copy = async () => {
		const output = await readOutput().catch(() => undefined)
		try {
			await copyPlainText(plainTerminalText(output ?? '').trim() || line)
			if (mounted.current) setCopied(true)
		} catch {
			if (mounted.current) setCopied(false)
		}
	}
	return (
		<div className="dev-server-line">
			<code>{plainTerminalText(line)}</code>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label={copied ? 'Copied' : 'Copy the output'}
				title={copied ? 'Copied' : 'Copy the output'}
				onClick={() => void copy()}
			>
				{copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
			</Button>
		</div>
	)
}

export function DevServerCard({
	card: { kind, server },
	onRetry,
	onAsk,
	asked,
	onShowStart,
	readOutput,
}: DevServerCardProps) {
	const { name } = server
	if (kind === 'starting')
		return (
			// biome-ignore lint/a11y/useSemanticElements: an output holds phrasing content only.
			<div className="browser-empty dev-server-card" data-dev-server-card={kind} role="status">
				<LoaderCircleIcon className="task-spinner size-5" aria-hidden="true" />
				<p>Starting {name}…</p>
			</div>
		)
	if (kind === 'stopped')
		return (
			// biome-ignore lint/a11y/useSemanticElements: an output holds phrasing content only.
			<div className="browser-empty dev-server-card" data-dev-server-card={kind} role="status">
				<div className="dev-server-stopped">
					<ServerIcon className="size-4" aria-hidden="true" />
					<span className="dev-server-stopped-name">{name}</span>
					<span>Stopped</span>
					<Button
						type="button"
						size="xs"
						ref={arrive}
						aria-label={`Restart ${name}`}
						onClick={onRetry}
					>
						Restart
					</Button>
				</div>
				<p>Its server has ended. Restart it, or close the pane.</p>
				{onShowStart && <ShowStartPage onClick={onShowStart} />}
			</div>
		)
	const failed = kind === 'failed'
	const sentence = failed
		? failureSentence(server)
		: kind === 'declined'
			? 'Starting it needs your approval.'
			: 'The permission settings of this conversation do not allow starting it.'
	const line = failed ? failureLine(server) : undefined
	// Another conversation's server is nothing this one can do anything about.
	const askable =
		kind === 'refused' || (failed && !server.failure?.heldElsewhere) ? onAsk : undefined
	return (
		// biome-ignore lint/a11y/useSemanticElements: an output holds phrasing content only.
		<div className="browser-empty dev-server-card" data-dev-server-card={kind} role="status">
			{failed ? (
				<TriangleAlertIcon className="size-5" aria-hidden="true" />
			) : (
				<ServerIcon className="size-5" aria-hidden="true" />
			)}
			<p className="browser-error-title">
				{name} {failed ? 'failed to start' : 'was not started'}
			</p>
			{sentence && <p>{sentence}</p>}
			{line && <ErrorLine line={line} readOutput={readOutput} />}
			<div className="dev-server-actions">
				{kind !== 'refused' && (
					<Button type="button" ref={arrive} onClick={onRetry}>
						Try again
					</Button>
				)}
				{askable && (
					<Button type="button" variant="secondary" disabled={asked} onClick={askable}>
						{asked ? 'Sent' : 'Ask Namzu'}
					</Button>
				)}
				{onShowStart && <ShowStartPage onClick={onShowStart} />}
			</div>
		</div>
	)
}

/**
 * The card that stands in the page's place for the tab being looked at, or nothing. A page a card
 * stood in for is loaded again once its server is back.
 */
export function useDevServerCard(
	servers: PaneServers | undefined,
	tab: BrowserTabView | undefined,
	act: ((request: BrowserPaneRequest) => void) | undefined,
): ReactNode {
	const view = typeof servers?.view === 'object' ? servers.view : undefined
	const card = servers && view ? serverCard(view, tab, servers.ran, servers.putAway) : undefined
	const stoodIn = useRef<{ tab: string; name: string }>(undefined)
	// A server stopped because nobody was looking starts again as its page is looked at again.
	const returnedTo =
		card?.kind === 'stopped' && card.server.rested && tab ? `${tab.id}:${card.server.name}` : ''
	const woken = useRef('')
	useEffect(() => {
		if (!returnedTo) woken.current = ''
		// A window that is not up still draws its pane: nobody is back at it.
		else if (woken.current !== returnedTo && document.visibilityState === 'visible') {
			woken.current = returnedTo
			servers?.wake?.()
		}
		if (card && tab) {
			stoodIn.current = { tab: tab.id, name: card.server.name }
			return
		}
		const was = stoodIn.current
		stoodIn.current = undefined
		if (view && serverBack(view, was, tab)) act?.({ kind: 'reload' })
	})
	if (!servers || !card) return undefined
	const { server } = card
	const ask = servers.ask
	return (
		<DevServerCard
			key={`${server.name}:${server.attempt}:${card.kind}`}
			card={card}
			onRetry={() => servers.run(server.name, { tab: tab?.id, address: tab?.address })}
			onAsk={
				ask
					? () => {
							servers.noteAsked(server)
							ask(server)
						}
					: undefined
			}
			asked={servers.asked(server)}
			onShowStart={
				tab
					? () => {
							servers.dismiss(server)
							// The start page is an empty tab; a tab that shows nothing is one already.
							if (tab.address) act?.({ kind: 'new' })
						}
					: undefined
			}
			readOutput={() => servers.output(server.name)}
		/>
	)
}
