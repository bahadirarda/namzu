import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type {
	VoiceHistoryApi,
	VoiceHistoryKind,
	VoiceHistorySession,
	VoiceHistoryView,
} from '../shared/voice-history.js'
import { Button } from './ui/button.js'
import './theme.css'

const LABELS: Record<VoiceHistoryKind, string> = {
	said: 'You said',
	typed: 'You typed',
	task: 'Task, as the voice model worded it',
	answer: 'Answer',
	done: 'Done',
	sent: 'Sent, not checked',
	unsure: 'Not confirmed',
}

const MODES = {
	shared: 'Voice with screen sharing',
	plan: 'Subscription voice',
	local: 'Voice on this device',
} as const

/** The window follows the app's light or dark choice, which the system is told of. */
function followAppearance() {
	const dark = window.matchMedia('(prefers-color-scheme: dark)')
	const apply = () => document.documentElement.classList.toggle('dark', dark.matches)
	apply()
	dark.addEventListener('change', apply)
}

function Session({ session }: { session: VoiceHistorySession }) {
	const when = new Date(session.at)
	const name = session.voice ? MODES[session.voice] : 'Typed'
	return (
		<section className="rounded-[var(--radius-panel)] border border-border bg-card p-3">
			<h2 className="font-medium text-sm">
				<time dateTime={when.toISOString()}>
					{when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
				</time>
				<span className="text-muted-foreground"> · {name}</span>
			</h2>
			{session.voice === 'shared' && (
				<p className="mt-1 text-muted-foreground text-xs">
					What you say while the screen is shared is not written down.
				</p>
			)}
			<ul className="mt-2 flex flex-col gap-2">
				{session.entries.map((entry, index) => (
					// Entries only ever join the end of a session.
					// biome-ignore lint/suspicious/noArrayIndexKey: they have no name of their own.
					<li key={index} className="text-sm">
						<span className="block text-muted-foreground text-xs">
							{LABELS[entry.kind]}
							{entry.times ? ` · ${entry.times} times` : ''}
						</span>
						<span className="block select-text whitespace-pre-wrap break-words">{entry.text}</span>
					</li>
				))}
			</ul>
		</section>
	)
}

export function VoiceHistoryPage({ api }: { api: VoiceHistoryApi }) {
	const [view, setView] = useState<VoiceHistoryView>()
	const [problem, setProblem] = useState<string>()
	const [asking, setAsking] = useState(false)
	const cancel = useRef<HTMLButtonElement>(null)
	const read = useCallback(() => {
		api.read().then(
			(next) => {
				setView(next)
				setProblem(undefined)
			},
			() => setProblem('The history could not be read.'),
		)
	}, [api])
	useEffect(() => {
		read()
		const stop = api.onChanged(read)
		// Settings may have changed whether it is sent while this window was behind.
		window.addEventListener('focus', read)
		return () => {
			stop()
			window.removeEventListener('focus', read)
		}
	}, [api, read])
	useEffect(() => {
		if (asking) cancel.current?.focus()
	}, [asking])
	const sessions = view?.sessions ?? []
	const clear = () => {
		setAsking(false)
		api
			.clear()
			.then(read, (error: unknown) =>
				setProblem(error instanceof Error ? error.message : 'The history could not be cleared.'),
			)
	}
	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<header className="flex flex-col gap-2 border-border border-b p-4">
				<div className="flex items-center justify-between gap-3">
					<h1 className="font-medium text-lg">Computer Use history</h1>
					{sessions.length > 0 && !asking && (
						<Button variant="outline" size="sm" onClick={() => setAsking(true)}>
							Clear history
						</Button>
					)}
				</div>
				<p className="text-muted-foreground text-xs">
					Kept only on this computer: words, answers and steps, no pictures or sound.
				</p>
				{view && (
					<p className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
						<span>
							{view.recall
								? 'A short summary of recent voice sessions is sent to ChatGPT when subscription voice starts.'
								: 'Nothing from earlier sessions is sent when voice starts.'}
						</span>
						<Button
							variant="link"
							size="micro"
							className="underline"
							onClick={() => api.settings()}
						>
							Change in Settings
						</Button>
					</p>
				)}
				{asking && (
					<div className="flex flex-wrap items-center gap-2" role="alert">
						<span className="text-sm">Clear the whole history? This cannot be undone.</span>
						<Button ref={cancel} variant="outline" size="sm" onClick={() => setAsking(false)}>
							Cancel
						</Button>
						<Button variant="destructive" size="sm" onClick={clear}>
							Clear
						</Button>
					</div>
				)}
				{problem && (
					<p className="text-destructive text-sm" role="alert">
						{problem}
					</p>
				)}
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto p-4">
				{view && sessions.length === 0 ? (
					<p className="text-muted-foreground text-sm">
						Nothing yet. What you ask in the Computer Use bar, and what it answers and does, shows
						up here.
					</p>
				) : (
					<div className="flex flex-col gap-3">
						{sessions.map((session) => (
							<Session key={session.id} session={session} />
						))}
					</div>
				)}
			</div>
		</main>
	)
}

if (typeof document !== 'undefined') {
	const root = document.getElementById('root')
	if (root && window.voiceHistory) {
		followAppearance()
		createRoot(root).render(<VoiceHistoryPage api={window.voiceHistory} />)
	}
}
