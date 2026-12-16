import { MicOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ControlBarApi, ControlBarState } from '../shared/control-bar.js'
import { planLanguage, planLanguages, preferredLanguage } from '../shared/plan-voice-language.js'
import { useControlBarPosition } from './control-bar-position.js'
import { useControlBarVoice } from './control-bar-voice.js'
import { ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, MicrophoneIcon, XIcon } from './icons.js'
import { MacHelperCard } from './mac-helper-card.js'
import { TemporaryControlNote } from './temporary-control-note.js'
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
					{approval.provider?.keep ?? 'Deny'}
				</button>
				{approval.once && (
					<button type="button" disabled={pending} onClick={() => void answer('once')}>
						Allow once
					</button>
				)}
				<button type="button" disabled={pending} onClick={() => void answer('allow')}>
					{approval.provider?.allow ?? 'Allow'}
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
	useControlBarPosition(bar, api)
	const [language, setLanguage] = useState(() =>
		preferredLanguage(typeof navigator === 'undefined' ? [] : (navigator.languages ?? [])),
	)
	const input = useRef<HTMLTextAreaElement>(null)
	const [draft, setDraft] = useState('')
	const [chooseVoice, setChooseVoice] = useState(false)
	const [source, setSource] = useState<'plan' | 'local'>()
	const [preview, setPreview] = useState('')
	const [sending, setSending] = useState(false)
	const [issue, setIssue] = useState<{ message: string; setup?: boolean; sendFailed?: boolean }>()
	const busy = !!(state?.running || state?.approval)
	const continuous = state?.continuous === true
	const available = !!state && !busy && !sending
	const inFlight = useRef(false)
	const [followUp, setFollowUp] = useState(false)
	const send = async (request: string, dictation?: number) => {
		const text = request.trim()
		if (!available || !text || inFlight.current) return
		if (text.length > limit) {
			setIssue({ message: 'That request is too long. Try a shorter one.' })
			return
		}
		setIssue(undefined)
		inFlight.current = true
		setFollowUp(false)
		setSending(true)
		try {
			await api.send(text, dictation)
			setDraft((value) => (value.trim() === text ? '' : value))
		} catch {
			setDraft(text)
			setIssue({ message: 'Couldn’t send the request. Try again.', sendFailed: true })
		} finally {
			inFlight.current = false
			setSending(false)
		}
	}

	const voice = useControlBarVoice(api, {
		continuous,
		onTranscript: (text, dictation) => {
			if (document.hidden) return
			if (available && !draft.trim() && !inFlight.current && (!continuous || (dictation ?? 0) > 0))
				void send(text, dictation)
			else if (continuous) {
				// A late utterance cannot consent or silently replace the current task.
				setFollowUp(true)
				setDraft((value) => [value, text].filter(Boolean).join(' ').slice(0, limit))
			}
		},
		onError: (message, setup) => {
			setSource(undefined)
			setPreview('')
			setIssue({ message, setup })
		},
	})
	const dictating = voice.phase !== 'off'
	const reviewing = followUp && !!draft && continuous
	const canType = available && (!dictating || reviewing) && !chooseVoice
	const liveChoice = continuous && !!api.planVoiceStart
	const startVoice = (mode: 'plan' | 'local') => {
		setPreview('')
		setIssue(undefined)
		setSource(mode)
		setChooseVoice(false)
		void voice.toggle(mode === 'plan', language)
	}
	useEffect(() => {
		if (!dictating || source !== 'plan') {
			setPreview('')
			return
		}
		return api.onPlanPreview?.(setPreview)
	}, [dictating, source, api])
	useEffect(() => {
		if (!continuous) {
			setChooseVoice(false)
			setSource(undefined)
		}
	}, [continuous])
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
		if (busy && !continuous) voice.cancel()
		if (canType) input.current?.focus()
	}, [busy, canType, continuous, voice.cancel])

	useEffect(() => {
		const visibility = () => {
			if (document.hidden) voice.cancel()
			else if (canType) input.current?.focus()
		}
		const key = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.isComposing) return
			event.preventDefault()
			if (chooseVoice) {
				setChooseVoice(false)
				return
			}
			if (busy) {
				voice.cancel()
				api.stop()
			} else if (dictating) voice.cancel()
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
	}, [api, busy, sending, dictating, canType, voice.cancel, chooseVoice])

	const status = state?.approval
		? 'Waiting for permission'
		: busy
			? (state?.step ?? 'Working…')
			: sending
				? 'Sending…'
				: continuous && voice.phase === 'listening'
					? source === 'plan'
						? 'Listening · Subscription'
						: 'Listening · Local'
					: voiceStatus[voice.phase]
	const mic = continuous
		? dictating
			? 'Mute microphone'
			: busy
				? 'Unmute microphone'
				: 'Start listening. Send after a pause.'
		: voiceLabels[voice.phase]
	const microphone = (
		<button
			type="button"
			aria-label={mic}
			aria-pressed={dictating}
			title={mic}
			className="control-action control-mic"
			data-active={dictating}
			disabled={!state || sending || (followUp && !!draft && !dictating)}
			onClick={() => {
				setIssue(undefined)
				if (dictating) {
					void voice.toggle()
					return
				}
				if (liveChoice && !source) {
					setChooseVoice(!chooseVoice)
					return
				}
				startVoice(liveChoice && source === 'plan' ? 'plan' : 'local')
			}}
		>
			{!continuous && dictating ? (
				<span className="control-square" aria-hidden="true" />
			) : busy && !dictating ? (
				<MicOff className="size-4" aria-hidden="true" />
			) : (
				<MicrophoneIcon className="size-4" aria-hidden="true" />
			)}
		</button>
	)
	const message = issue?.sendFailed
		? (state?.error ?? issue.message)
		: (issue?.message ?? state?.error)

	return (
		<main
			ref={bar}
			className="control-bar"
			data-busy={busy}
			data-docked={state?.docked === true}
			aria-label="Computer Use"
		>
			{busy && (
				<svg className="control-mark" viewBox="0 0 64 64" aria-hidden="true">
					<defs>
						<radialGradient id="bar-color" cx="40%" cy="24%" r="79%">
							<stop stopColor="#b3f6ff" />
							<stop offset=".47" stopColor="#62bcf5" />
							<stop offset=".83" stopColor="#396de1" />
							<stop offset="1" stopColor="#92d7ff" />
						</radialGradient>
						<linearGradient id="bar-edge" x2=".2" y2="1">
							<stop stopColor="#effcff" />
							<stop offset=".55" stopColor="#66a1df" />
							<stop offset="1" stopColor="#acdfff" />
						</linearGradient>
					</defs>
					<path
						d="M32 2C38 2 42 5 44 10C55 9 62 21 56 32C62 43 55 55 44 54C40 65 24 65 20 54C9 55 2 43 8 32C2 21 9 9 20 10C22 5 26 2 32 2Z"
						fill="url(#bar-color)"
						stroke="url(#bar-edge)"
						strokeWidth="1.5"
					/>
					<path d="M21 21h5.5v5.5H32V32h5.5V21H43v22h-5.5v-5.5H32V32h-5.5v11H21Z" fill="#133f68" />
				</svg>
			)}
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
				{status && !(available && reviewing) && (
					<output className="control-status" data-listening={voice.phase === 'listening'}>
						<span>
							{busy && state?.app ? `${state.app} · ` : ''}
							{status}
						</span>
					</output>
				)}
				<textarea
					ref={input}
					rows={1}
					hidden={!!status && !(available && reviewing)}
					disabled={!canType}
					aria-label="Control computer"
					placeholder="Control computer"
					maxLength={limit}
					value={draft}
					onChange={(event) => {
						setDraft(event.target.value)
						if (!event.target.value) setFollowUp(false)
						setIssue(undefined)
					}}
					onKeyDown={(event) => {
						if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
						event.preventDefault()
						if (canSend) void send(draft)
					}}
				/>
				{((busy && continuous) || (canSend && dictating)) && microphone}
				{busy ? (
					<button
						type="button"
						className="control-action control-stop"
						aria-label="Stop task"
						title="Stop task"
						onClick={() => {
							voice.cancel()
							api.stop()
						}}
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
					microphone
				)}
			</div>
			<div className="control-notes" aria-live="polite">
				{chooseVoice && (
					<section className="control-note" aria-label="Voice input source">
						<h2>Choose voice input</h2>
						<label className="control-language">
							Subscription language
							<select value={language} onChange={(e) => setLanguage(planLanguage(e.target.value))}>
								{Object.entries(planLanguages).map(([code, label]) => (
									<option key={code} value={code}>
										{label}
									</option>
								))}
							</select>
						</label>
						<p>
							Subscription sends audio to ChatGPT Realtime through Codex. On this device uses a
							downloaded model. Both send the finished request to your task model after a pause.
						</p>
						<div className="control-choices">
							<button type="button" onClick={() => setChooseVoice(false)}>
								Cancel
							</button>
							<button type="button" onClick={() => startVoice('local')}>
								On this device
							</button>
							<button type="button" onClick={() => startVoice('plan')}>
								Subscription
							</button>
						</div>
					</section>
				)}
				{dictating && preview && (
					<TemporaryControlNote key={preview} label="Speech preview" durationMs={4500}>
						<section className="control-note">
							<p className="control-reply" data-folded="true">
								{preview}
							</p>
						</section>
					</TemporaryControlNote>
				)}
				{!dictating && !chooseVoice && liveChoice && source && !busy && !draft && (
					<div className="control-source">
						<button type="button" onClick={() => setChooseVoice(true)}>
							{source === 'plan' ? 'Subscription' : 'On this device'} · Change
						</button>
					</div>
				)}
				{followUp && draft && (
					<section className="control-note">
						{dictating ? 'Listening. ' : ''}Review your follow-up before sending.
					</section>
				)}
				{state?.approval && (
					<ControlBarApproval key={state.approval.id} approval={state.approval} api={api} />
				)}
				{message && (
					<TemporaryControlNote key={message} label="Notice" durationMs={12000}>
						<section className="control-note">
							<p role="alert">{message}</p>
							{issue?.setup && (
								<button type="button" className="control-link" onClick={() => api.settings()}>
									Open Speech settings
								</button>
							)}
						</section>
					</TemporaryControlNote>
				)}
				{!busy && !sending && state?.result && (
					<TemporaryControlNote
						key={state.result}
						label="Task result"
						durationMs={Math.min(16000, Math.max(5500, state.result.length * 75))}
					>
						<div hidden={!!preview || chooseVoice || !!draft}>
							<ControlBarReply text={state.result} />
						</div>
					</TemporaryControlNote>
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
