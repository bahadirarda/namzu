import { useState } from 'react'
import type { McpServersView } from '../shared/protocol.js'
import { InfoIcon, XIcon } from './icons.js'
import { Button } from './ui/button.js'

const quoted = (names: readonly string[]): string => {
	const all = names.map((name) => `“${name}”`)
	return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

/** What the line says: which servers are missing, and what Retry found. */
export function toolServersText(
	missing: readonly string[],
	connected: readonly string[],
	tried: boolean,
): string {
	const still = missing.filter((name) => !connected.includes(name))
	if (still.length === 0)
		return `${quoted(missing)} answered when tried again. ${missing.length === 1 ? 'Its' : 'Their'} tools should come with your next message.`
	const line = `${quoted(still)} ${still.length === 1 ? 'isn’t' : 'aren’t'} connected, so Namzu is working without ${still.length === 1 ? 'its' : 'their'} tools.`
	return tried ? `${line} Retry didn’t reach ${still.length === 1 ? 'it' : 'them'}.` : line
}

/**
 * One quiet line for a conversation that runs without some of its tool servers: it names them, tries
 * them again here, and leads to the page where a server is signed in.
 */
export function ToolServersNotice({
	missing,
	view,
	onTest,
	onManage,
	onDismiss,
}: {
	missing: readonly string[]
	/** The project's servers, where they can be read: says which one wants a sign-in. */
	view: McpServersView | null | undefined
	/** Tries one server; absent where the engine offers no such action. */
	onTest?: (name: string) => Promise<McpServersView | null>
	onManage: () => void
	onDismiss: () => void
}) {
	const [busy, setBusy] = useState(false)
	const [connected, setConnected] = useState<readonly string[]>([])
	const [tried, setTried] = useState(false)
	const still = missing.filter((name) => !connected.includes(name))
	const needsSignIn = view?.servers.some(
		(server) => server.needsAuthorization && still.includes(server.name),
	)
	const retry = async () => {
		if (!onTest) return
		setBusy(true)
		const found: string[] = []
		for (const name of still) {
			// A server that could not be tried is still missing.
			const next = await onTest(name).catch(() => null)
			if (next?.servers.some((server) => server.name === name && server.state === 'connected'))
				found.push(name)
		}
		setConnected((before) => [...before, ...found])
		setTried(true)
		setBusy(false)
	}
	return (
		<div className="connection-error">
			<output className="flex w-full justify-center">
				<div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
					<div className="flex min-w-0 flex-1 items-start gap-2 text-base text-foreground">
						<InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
						<p className="min-w-0 flex-1 break-words">
							{toolServersText(missing, connected, tried)}
						</p>
					</div>
					{still.length > 0 && onTest && (
						<Button variant="outline" size="sm" disabled={busy} onClick={() => void retry()}>
							{busy ? 'Trying…' : 'Retry'}
						</Button>
					)}
					{still.length > 0 && (needsSignIn || !onTest) && (
						<Button variant="outline" size="sm" onClick={onManage}>
							{needsSignIn ? 'Sign in' : 'Tool servers'}
						</Button>
					)}
					<Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
						<XIcon />
					</Button>
				</div>
			</output>
		</div>
	)
}
