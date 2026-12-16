import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ControlBarApi, ControlBarState } from '../shared/control-bar.js'
import { useControlBarVoice } from './control-bar-voice.js'
import { ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, MicrophoneIcon, XIcon } from './icons.js'
import { MacHelperCard } from './mac-helper-card.js'
import './theme.css'
import './control-bar.css'

const limit = 4000

/** Subscribe before reading. A slow initial snapshot must never replace a newer approval. */
export function watchControlBar(
	api: Pick<ControlBarApi, 'state' | 'onState'>,
	show: (state: ControlBarState) => void,
) {
	let awaitingSnapshot = true
	const unsubscribe = api.onState((state) => {
		awaitingSnapshot = false
		show(state)
	})
	void api.state().then(
		(state) => {
			if (awaitingSnapshot) show(state)
		},
		() => {
			if (awaitingSnapshot)
				show({ running: false, error: 'Couldn’t load Computer Use. Reopen this window.' })
		},
	)
	return () => {
		awaitingSnapshot = false
		unsubscribe()
	}
}

function ControlBarReply({ text }: { text: string }) {
	const [expanded, setExpanded] = useState(false)
	const long = text.length > 150 || text.split('\n').length > 3
	const Chevron = expanded ? ChevronUpIcon : ChevronDownIcon
	return (
		<section className="control-note" aria-label="Reply">
			<p className="control-reply" data-folded={long && !expanded}>
				{text}
			</p>
			{long && (
				<button
					type="button"
					className="control-link"
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
				>
					{expanded ? 'Show less' : 'Show full reply'}{' '}
					<Chevron className="size-4" aria-hidden="true" />
				</button>
			)}
		</section>
	)
}

type Approval = NonNullable<ControlBarState['approval']>

function ControlBarApproval({
	approval,
	api,
}: { approval: Approval; api: Pick<ControlBarApi, 'answer'> }) {
	const [pending, setPending] = useState(false)
	const [failed, setFailed] = useState(false)
	const answer = async (choice: Parameters<ControlBarApi['answer']>[1]) => {
		if (pending) return
		setPending(true)
		setFailed(false)
		try {
			await api.answer(approval.id, choice)
		} catch {
			setPending(false)
			setFailed(true)
		}
	}
	return (
		<section className="control-note" aria-label="Permission requested">
			<h2>{approval.title}</h2>
			{approval.detail && <p>{approval.detail}</p>}
			{failed && <p role="alert">Couldn’t record that choice. Try again.</p>}
			<div className="control-choices">
				<button type="button" disabled={pending} onClick={() => void answer('deny')}>
					Deny
				</button>
				{approval.once && (
					<button type="button" disabled={pending} onClick={() => void answer('once')}>
						Allow once
					</button>
				)}
				<button type="button" disabled={pending} onClick={() => void answer('allow')}>
					Allow
				</button>
			</div>
		</section>
	)
}

const voiceLabels = {
	off: 'Dictate a request. Press again to send.',
	starting: 'Cancel microphone',
	listening: 'Finish dictation and send',
	transcribing: 'Cancel dictation',
}

const voiceStatus = {
	off: '',
	starting: 'Starting microphone…',
	listening: 'Listening… Esc to cancel',
	transcribing: 'Transcribing…',
}

function ControlBar({ api }: { api: ControlBarApi }) {
	const [state, setState] = useState<ControlBarState>()
	useEffect(() => watchControlBar(api, setState), [api])
	return <ControlBarView api={api} state={state} />
}

export function ControlBarView({ api, state }: { api: ControlBarApi; state?: ControlBarState }) {
	const bar = useRef<HTMLElement>(null)
	const input = useRef<HTMLTextAreaElement>(null)
	const [draft, setDraft] = useState('')
	const [sending, setSending] = useState(false)
	const [issue, setIssue] = useState<{ message: string; setup?: boolean; sendFailed?: boolean }>()
	const busy = !!(state?.running || state?.approval)
	const available = !!state && !busy && !sending
	const send = async (request: string) => {
		const text = request.trim()
		if (!available || !text) return
		if (text.length > limit) {
			setIssue({ message: 'That request is too long. Try a shorter one.' })
			return
		}
		setIssue(undefined)
		setSending(true)
		try {
			await api.send(text)
			setDraft('')
		} catch {
			setDraft(text)
			setIssue({ message: 'Couldn’t send the request. Try again.', sendFailed: true })
		} finally {
			setSending(false)
		}
	}

	const voice = useControlBarVoice(api, {
		onTranscript: (text) => {
			if (!document.hidden && !draft.trim()) void send(text)
		},
		onError: (message, setup) => setIssue({ message, setup }),
	})
	const dictating = voice.phase !== 'off'
	const canType = available && !dictating
	const canSend = canType && !!draft.trim()

	useLayoutEffect(() => {
		const element = bar.current
		if (!element) return
		let height = 0
		const resize = () => {
			const next = Math.min(470, Math.ceil(element.getBoundingClientRect().height))
			if (next && next !== height) {
				height = next
				api.resize(height)
			}
		}
		resize()
		const observer = new ResizeObserver(resize)
		observer.observe(element)
		return () => observer.disconnect()
	}, [api])

	useEffect(() => {
		if (busy) voice.cancel()
		if (canType) input.current?.focus()
	}, [busy, canType, voice.cancel])

	useEffect(() => {
		const visibility = () => {
			if (document.hidden) voice.cancel()
			else if (canType) input.current?.focus()
		}
		const key = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.isComposing) return
			event.preventDefault()
			if (dictating) voice.cancel()
			else if (busy) api.stop()
			else if (!sending) api.close()
		}
		document.addEventListener('visibilitychange', visibility)
		window.addEventListener('pagehide', voice.cancel)
		window.addEventListener('keydown', key)
		return () => {
			document.removeEventListener('visibilitychange', visibility)
			window.removeEventListener('pagehide', voice.cancel)
			window.removeEventListener('keydown', key)
		}
	}, [api, busy, sending, dictating, canType, voice.cancel])

	const status = state?.approval
		? 'Waiting for permission'
		: busy
			? 'Working…'
			: sending
				? 'Sending…'
				: voiceStatus[voice.phase]
	const mic = voiceLabels[voice.phase]
	const message = issue?.sendFailed
		? (state?.error ?? issue.message)
		: (issue?.message ?? state?.error)

	return (
		<main ref={bar} className="control-bar" aria-label="Computer Use">
			<div className="control-pill">
				<button
					type="button"
					aria-label="Close Computer Use"
					title="Close Computer Use"
					className="control-close"
					onClick={() => {
						voice.cancel()
						api.close()
					}}
				>
					<XIcon className="size-4" aria-hidden="true" />
				</button>
				{status && (
					<output className="control-status" data-listening={voice.phase === 'listening'}>
						{status}
					</output>
				)}
				<textarea
					ref={input}
					rows={1}
					hidden={!!status}
					disabled={!canType}
					aria-label="Control computer"
					placeholder="Control computer"
					maxLength={limit}
					value={draft}
					onChange={(event) => {
						setDraft(event.target.value)
						setIssue(undefined)
					}}
					onKeyDown={(event) => {
						if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
						event.preventDefault()
						if (canSend) void send(draft)
					}}
				/>
				{busy ? (
					<button
						type="button"
						className="control-action"
						aria-label="Stop task"
						title="Stop task"
						onClick={() => api.stop()}
					>
						<span className="control-square" aria-hidden="true" />
					</button>
				) : canSend ? (
					<button
						type="button"
						aria-label="Send request"
						title="Send request"
						className="control-action control-send"
						onClick={() => void send(draft)}
					>
						<ArrowUpIcon className="size-4" aria-hidden="true" />
					</button>
				) : (
					<button
						type="button"
						aria-label={mic}
						title={mic}
						className="control-action"
						data-active={dictating}
						disabled={!available}
						onClick={() => {
							setIssue(undefined)
							void voice.toggle()
						}}
					>
						{dictating ? (
							<span className="control-square" aria-hidden="true" />
						) : (
							<MicrophoneIcon className="size-4" aria-hidden="true" />
						)}
					</button>
				)}
			</div>
			<div className="control-notes" aria-live="polite">
				{state?.approval && (
					<ControlBarApproval key={state.approval.id} approval={state.approval} api={api} />
				)}
				{message && (
					<section className="control-note">
						<p role="alert">{message}</p>
						{issue?.setup && (
							<button type="button" className="control-link" onClick={() => api.settings()}>
								Open Speech settings
							</button>
						)}
					</section>
				)}
				{!busy && !sending && state?.result && (
					<ControlBarReply key={state.result} text={state.result} />
				)}
				{state && api.macHelperPermissions && (
					<div hidden={busy || sending}>
						<MacHelperCard api={api} placement="chat" />
					</div>
				)}
			</div>
		</main>
	)
}

if (typeof document !== 'undefined') {
	const root = document.getElementById('root')
	if (root && window.controlBar) createRoot(root).render(<ControlBar api={window.controlBar} />)
}
