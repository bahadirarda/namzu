import { AudioLines, History, Loader, MicOff, ScreenShare, ShieldAlert } from 'lucide-react'
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Markdown from 'react-markdown'
import { isControlCorrection, isControlStop } from '../main/voice-endpointing.js'
import { BAR_VOICE_MESSAGES } from '../shared/control-bar-voice.js'
import { type ControlBarApi, type ControlBarState, TASK_STOPPED } from '../shared/control-bar.js'
import { ignoreHeldKey } from './approval-gate.js'
import { ControlBarAccess } from './control-bar-access.js'
import { useControlBarPosition } from './control-bar-position.js'
import type { ScreenVoiceActivity } from './control-bar-turns.js'
import { failureMessage, useControlBarVoice } from './control-bar-voice.js'
import { useScreenQuestion } from './control-screen-question.js'
import {
	ControlTaskQueue,
	QueueToggle,
	REQUEST_LIMIT as limit,
	useControlQueue,
} from './control-task-queue.js'
import { ArrowUpIcon, MicrophoneIcon, TriangleAlertIcon, XIcon } from './icons.js'
import { MacHelperCard } from './mac-helper-card.js'
import { TemporaryControlNote } from './temporary-control-note.js'
import './theme.css'
import './control-bar.css'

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
	return (
		<section className="control-note control-reply" aria-label="Reply">
			<Markdown skipHtml unwrapDisallowed allowedElements={['br']}>
				{text}
			</Markdown>
		</section>
	)
}

/** What a safety check of the voice service blocked. It stays until it is answered or replaced. */
function ControlBarBlocked({
	blocked,
	approve,
	dismiss,
}: {
	blocked: NonNullable<ControlBarState['blocked']>
	approve: (cardId: string) => Promise<boolean>
	dismiss: (cardId: string) => void
}) {
	const [pending, setPending] = useState(false)
	const [failed, setFailed] = useState(false)
	const allow = async () => {
		if (pending) return
		setPending(true)
		setFailed(false)
		// One that left takes the card away.
		if (await approve(blocked.id)) return
		setPending(false)
		setFailed(true)
	}
	return (
		<section
			className="control-note control-blocked"
			aria-label="Blocked action"
			onKeyDownCapture={ignoreHeldKey}
		>
			<ShieldAlert aria-hidden="true" size={28} />
			<h2>{blocked.title}</h2>
			{blocked.reason && <p>{blocked.reason}</p>}
			{failed && <p role="alert">Couldn’t send your approval. Try again.</p>}
			<div className="control-choices">
				<button type="button" onClick={() => dismiss(blocked.id)}>
					Dismiss
				</button>
				{blocked.approvable && (
					<button
						type="button"
						className="control-approve"
						title="Sends your approval now"
						disabled={pending}
						onClick={() => void allow()}
					>
						Approve
					</button>
				)}
			</div>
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
		<section
			className="control-note"
			aria-label="Permission requested"
			onKeyDownCapture={ignoreHeldKey}
		>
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
				{approval.always && (
					<button
						type="button"
						disabled={pending}
						title="Allow in every conversation, until you remove it in Settings"
						onClick={() => void answer('always')}
					>
						Always allow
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

const activityStatus: Record<ScreenVoiceActivity, string> = {
	audio: 'Listening',
	waiting: 'Listening',
	sent: 'Listening',
	low: 'Listening',
	stalled: 'Voice connection stalled. Restart listening.',
	screenStalled: 'Waiting for screen…',
	unanswered: 'Listening',
}

const emptyDraft = { text: '', typed: false }
/** Offered while nothing has been asked yet. One is only put in the field, never sent. */
const examples = [
	'What is on my screen?',
	'Open my Downloads folder',
	'Work out 18 × 42 in the calculator',
]

/** A gap in the shared picture shorter than this is not spoken of. */
const PICTURE_GAP_MS = 1_500

/** A pause this long ends the typing: a draft left in the field does not hold the microphone. */
const TYPING_PAUSE_MS = 3_000

/** Whether the person is typing in the bar now. Focus and a draft that only stands there are not
 * typing, and a character an input method is composing is. */
function useTyping() {
	const [typing, setTyping] = useState(false)
	const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
	const composing = useRef(false)
	/** Grows with every change the person makes, to tell a newer edit from the one that was sent. */
	const edits = useRef(0)
	const [events] = useState(() => {
		const stop = () => {
			clearTimeout(pause.current)
			composing.current = false
			setTyping(false)
		}
		const typed = (text: string) => {
			edits.current++
			if (!text && !composing.current) return stop()
			clearTimeout(pause.current)
			setTyping(true)
			if (!composing.current) pause.current = setTimeout(stop, TYPING_PAUSE_MS)
		}
		const compose = (active: boolean, text: string) => {
			composing.current = active
			typed(text)
		}
		return { stop, typed, compose, edit: () => edits.current }
	})
	useEffect(() => {
		// Typing in another window is not typing here.
		window.addEventListener('blur', events.stop)
		return () => {
			window.removeEventListener('blur', events.stop)
			clearTimeout(pause.current)
		}
	}, [events])
	return { typing, ...events }
}

function ControlBar({ api }: { api: ControlBarApi }) {
	const [state, setState] = useState<ControlBarState>()
	useEffect(() => watchControlBar(api, setState), [api])
	return <ControlBarView api={api} state={state} />
}

export function ControlBarView({ api, state }: { api: ControlBarApi; state?: ControlBarState }) {
	const bar = useRef<HTMLElement>(null)
	useControlBarPosition(bar, api)
	const input = useRef<HTMLTextAreaElement>(null)
	const [editor, setEditor] = useState(emptyDraft)
	const draft = editor.text
	const clearDraft = (text: string) =>
		setEditor((value) => (value.text.trim() === text ? emptyDraft : value))
	const hasDraft = !!draft.trim()
	const keys = useTyping()
	/** The person's edits when the screen question under way was asked. */
	const askedEdit = useRef(0)
	useEffect(() => api.draftPresence(hasDraft, keys.typing), [api, hasDraft, keys.typing])
	// What was typed and not sent is there again when the bar is opened again.
	const ready = !!state
	const restored = useRef(false)
	const kept = state?.draft
	useEffect(() => {
		if (!ready) return
		if (!restored.current) {
			restored.current = true
			if (kept && !draft) return setEditor({ text: kept, typed: true })
		}
		api.keepDraft?.(draft)
	}, [api, ready, draft, kept])
	const [focused, setFocused] = useState(true)
	useEffect(() => {
		const read = () => setFocused(document.hasFocus?.() !== false)
		read()
		window.addEventListener('focus', read)
		window.addEventListener('blur', read)
		return () => {
			window.removeEventListener('focus', read)
			window.removeEventListener('blur', read)
		}
	}, [])
	/** 'key': asked by the key that starts talking, which starts the microphone only. */
	const [chooseVoice, setChooseVoice] = useState<boolean | 'key'>(false)
	/** A share was asked for and the other screens were never spoken of: the start waits. */
	const [askScreens, setAskScreens] = useState<{
		keepMuted: boolean
		fromOffer: boolean
	}>()
	/** The answer just given, until the state says it too. */
	const answeredScreens = useRef<'all' | 'one'>(undefined)
	/** Voice was started by the key from anywhere, which cannot share the screen: the share that was
	 * used last is offered with one press. */
	const [offerShare, setOfferShare] = useState(false)
	/** A share begun from that offer: if it cannot start, voice goes on without it. */
	const sharingFromOffer = useRef(false)
	const [sending, setSending] = useState(false)
	const [activity, setActivity] = useState<ScreenVoiceActivity>()
	/** The shared picture has been gone long enough to say so. */
	const [longGap, setLongGap] = useState(false)
	useEffect(() => {
		if (activity !== 'screenStalled') return setLongGap(false)
		const later = setTimeout(() => setLongGap(true), PICTURE_GAP_MS)
		return () => clearTimeout(later)
	}, [activity])
	/** A live screen session is reconnecting: seconds to the next attempt, 0 during one. */
	const [reconnect, setReconnect] = useState<number>()
	const reconnecting = reconnect !== undefined
	const [microphoneAway, setMicrophoneAway] = useState(false)
	const tasks = useControlQueue()
	const { queue, dispatch } = tasks
	const unsentQueue = queue.tasks.length > 0 || !!queue.draft.trim()
	useEffect(() => api.queuePresence?.(unsentQueue), [api, unsentQueue])
	/** A problem the person has to act on. It stays until they dismiss it or try again. */
	const [issue, setIssue] = useState<{
		message: string
		setup?: boolean
		sendFailed?: boolean
		/** Voice could not start or was lost: typing does not take it away, and it offers a retry. */
		voice?: boolean
		/** Spoken words that were not taken: said for a moment, and again for the next ones. */
		repeat?: number
	}>()
	const repeats = useRef(0)
	// A problem that waits for the person stays in front of it.
	const askToRepeat = () =>
		setIssue((value) =>
			value && !value.repeat
				? value
				: { message: 'Could you repeat that?', repeat: ++repeats.current },
		)
	const [dismissedError, setDismissedError] = useState<string>()
	const [dismissedWarning, setDismissedWarning] = useState<string>()
	const lastVoice = useRef<{ mode: 'plan' | 'local'; withScreen: boolean }>(undefined)
	const questionAvailable =
		state?.shareScreenAvailable === true &&
		!!api.screenVoicePrepare &&
		!!api.screenQuestionStart &&
		!!api.screenQuestionEvent &&
		!!api.onScreenQuestionEnded
	const question = useScreenQuestion(api, {
		enabled: questionAvailable,
		onAnswer: (asked) => {
			if (keys.edit() === askedEdit.current) clearDraft(asked)
		},
		onError: (message) => setIssue({ message }),
	})
	const [liveQuestion, setLiveQuestion] = useState(false)
	const asking = !!question.phase || liveQuestion
	const busy = !!(asking || state?.running || state?.approval)
	const escapeWatched = state?.escapeWatched === true
	const continuous = state?.continuous === true
	const available = !!state && !busy && !sending && !reconnecting
	const inFlight = useRef(false)
	/** Sends typed words into the live session when one is running; assigned once voice is known. */
	const typing = useRef<(text: string) => Promise<boolean>>(undefined)
	const send = async (request: string, voiceRequest?: { dictation?: number }): Promise<boolean> => {
		const text = request.trim()
		const live = voiceRequest ? undefined : typing.current
		// Outside a live session, words that stop or correct the running work are taken while it runs.
		const stops =
			busy && !voiceRequest && !live && (isControlStop(text) || isControlCorrection(text))
		if ((!available && !live && !stops) || !text || inFlight.current) return false
		if (text.length > limit) {
			setIssue({ message: 'That request is too long. Try a shorter one.' })
			return false
		}
		setIssue(undefined)
		inFlight.current = true
		setSending(true)
		const unsent = 'Couldn’t send the request. Try again.'
		const sent = keys.edit()
		try {
			if (live) {
				if (!(await live(text))) {
					setIssue({ message: unsent, sendFailed: true })
					return false
				}
			}
			const outcome: unknown = live ? undefined : await api.send(text, voiceRequest?.dictation)
			// A correction that only stopped the work stays in the field, to be sent once it has stopped.
			// An edit made while it was on its way is the next request, also where it reads the same.
			const stays = outcome === 'stopped' && isControlCorrection(text)
			if (!voiceRequest && !stays && keys.edit() === sent) clearDraft(text)
			return true
		} catch (error) {
			const message = live ? failureMessage(error, unsent) : unsent
			setIssue({ message, sendFailed: true })
			return false
		} finally {
			// The words are on their way: the microphone is heard again after them, unless the person
			// is already typing the next ones.
			if (!voiceRequest && keys.edit() === sent) keys.stop()
			inFlight.current = false
			setSending(false)
		}
	}

	const liveChoice = continuous && !!api.planVoiceStart
	const shareScreenAvailable =
		liveChoice &&
		state?.shareScreenAvailable === true &&
		!!api.screenVoicePrepare &&
		!!api.screenVoiceStart &&
		!!api.screenVoiceEvent
	const voice = useControlBarVoice(api, {
		continuous,
		screenShareAvailable: shareScreenAvailable,
		fullAccess: state?.fullAccess,
		feedbackBlocked: busy || sending || hasDraft,
		feedbackResult:
			state?.voiceNote?.id ??
			state?.replyId ??
			state?.result ??
			state?.error ??
			state?.voiceWarning?.id,
		sounds: state?.voiceSounds !== false,
		// Dictation that sends once goes on hearing while the queue is edited.
		typing: keys.typing && continuous,
		// What a muted voice waits for before it ends by itself. A question on the bar is waited for too.
		atRest: !busy && !sending && !keys.typing && !state?.checking && !askScreens,
		spokenReply: state?.voiceNote?.id,
		onActivity: setActivity,
		onReconnect: setReconnect,
		onMicrophone: setMicrophoneAway,
		onLevel: (height) => bar.current?.style.setProperty('--mic-level', String(height)),
		// Only dictation reports these. A live screen session asks for itself.
		onRepeat: () => {
			if (available && !draft && !inFlight.current && !document.hidden) askToRepeat()
		},
		onTranscript: (text, dictation) => {
			if (document.hidden) return
			if (dictation === -1 && isControlCorrection(text)) {
				if (!draft && !(queue.open && queue.draft)) setEditor({ text, typed: false })
				else askToRepeat()
				return
			}
			// A zero token means speech overlapped another task or could not be trusted.
			// Never put microphone text in the editor, including after a failed send.
			const allowed = continuous
				? typeof dictation === 'number' && Number.isSafeInteger(dictation) && dictation > 0
				: dictation === undefined
			if (!allowed || !available || draft || (queue.open && queue.draft) || inFlight.current) {
				askToRepeat()
				return
			}
			void send(text, { dictation })
		},
		microphone: state?.microphone,
		onUnconfirmed: (words) => {
			// Put back to be looked at, never sent again by itself. What is being written stays.
			const free = !draft && !(queue.open && queue.draft)
			if (free) setEditor({ text: words, typed: true })
			setIssue({
				message: free
					? 'The connection was lost before your words were confirmed. Check them before you send them again.'
					: `The connection was lost before this was confirmed: “${words}”`,
			})
		},
		onError: (message, setup, muted) => {
			if (!sharingFromOffer.current) return setIssue({ message, setup, voice: true })
			// The screen could not be shared: the microphone that was on goes on without it.
			sharingFromOffer.current = false
			setIssue({ message, setup })
			setOfferShare(true)
			void voice.toggle(true, 'auto', false, muted)
		},
	})
	useEffect(() => {
		if (voice.phase === 'listening') sharingFromOffer.current = false
	}, [voice.phase])
	const dictating = voice.phase !== 'off'
	const muted = voice.muted && dictating
	// Nothing of the microphone is sent while the person types, or while it delivers nothing.
	const paused =
		!muted && (keys.typing || microphoneAway) && continuous && voice.phase === 'listening'
	// A microphone that is away can be heard again before this says so, so only a pause for typing,
	// which silences it at once, is called one.
	const pausedLabel = keys.typing ? 'Voice paused' : 'Waiting for the microphone'
	// While the live session listens, typed words go to it as speech does, also while it works.
	const liveTyping =
		voice.phase === 'listening' &&
		voice.sharingScreen &&
		shareScreenAvailable &&
		!!voice.type &&
		!!api.screenVoiceType &&
		!asking
	typing.current = liveTyping ? voice.type : undefined
	const canType =
		!!state &&
		!asking &&
		// The field of a live session stays open while its words go out.
		(!sending || liveTyping) &&
		!state.approval &&
		(!dictating || continuous) &&
		!chooseVoice &&
		!reconnecting
	const queueAvailable =
		!!state &&
		!asking &&
		!state.approval &&
		!chooseVoice &&
		(busy || queue.open || !!queue.tasks.length || !!queue.draft)
	const queueVisible = queueAvailable && queue.open
	// The source used last is remembered, and only that: each start of the microphone and the screen
	// is still the person's press, with the line that says what it shares in front of them.
	const source = state?.voiceSource
	const chooseSource = liveChoice && !source
	const sharesScreen = source === 'plan' && state?.voiceShares === true && shareScreenAvailable
	const startVoice = (
		mode: 'plan' | 'local',
		withScreen = false,
		keepMuted = false,
		fromOffer = false,
	) => {
		setIssue(undefined)
		setOfferShare(false)
		sharingFromOffer.current = false
		// Nothing of another screen goes out before the person has said so.
		if (
			withScreen &&
			(state?.screens ?? 1) > 1 &&
			!state?.shareScreens &&
			!answeredScreens.current &&
			api.chooseScreens
		) {
			setChooseVoice(false)
			setAskScreens({ keepMuted, fromOffer })
			return
		}
		setAskScreens(undefined)
		lastVoice.current = { mode, withScreen }
		setChooseVoice(false)
		void voice.toggle(mode === 'plan', 'auto', withScreen, keepMuted)
		sharingFromOffer.current = fromOffer
	}
	const chooseScreens = (choice: 'all' | 'one') => {
		if (!askScreens) return
		answeredScreens.current = choice
		api.chooseScreens?.(choice)
		// The microphone as it is now: it may have been muted while the question was up.
		const keepMuted = askScreens.fromOffer ? muted : askScreens.keepMuted
		// Voice without the screen may be on from the key: the share takes its place.
		if (askScreens.fromOffer) voice.cancel()
		startVoice('plan', true, keepMuted, askScreens.fromOffer)
	}
	// Asked over a voice that has ended since: a choice there must not start another.
	useEffect(() => {
		if (askScreens?.fromOffer && !dictating) setAskScreens(undefined)
	}, [askScreens, dictating])
	useEffect(() => {
		if (!continuous) setChooseVoice(false)
	}, [continuous])
	/** The key that starts talking from anywhere was pressed. */
	const talk = useRef<() => void>(() => undefined)
	talk.current = () => {
		// The same key ends the voice that is on; a dictation that sends once is finished instead.
		if (reconnecting) return voice.cancel()
		if (dictating) return continuous ? voice.cancel() : void voice.toggle()
		// Which voice it is stays the person's own choice, made once.
		if (chooseSource) return setChooseVoice('key')
		startVoice(liveChoice && source === 'plan' ? 'plan' : 'local')
		setOfferShare(sharesScreen)
	}
	const voiceAsked = state?.voiceAsked
	const talked = useRef(0)
	useEffect(() => {
		if (!voiceAsked || talked.current === voiceAsked) return
		talked.current = voiceAsked
		api.voiceAskTaken?.(voiceAsked)
		talk.current()
	}, [api, voiceAsked])
	const canSend =
		canType &&
		!!draft.trim() &&
		(!busy || liveTyping || isControlStop(draft) || isControlCorrection(draft))
	const liveAsk =
		editor.typed &&
		voice.phase === 'listening' &&
		voice.sharingScreen &&
		shareScreenAvailable &&
		!!api.screenVoiceAsk &&
		!!api.onScreenVoiceAnswer
	const canAsk =
		canSend &&
		!busy &&
		!queueVisible &&
		(liveAsk || (!dictating && !voice.sharingScreen && questionAvailable))
	const ask = async () => {
		if (!canAsk || inFlight.current || document.hidden) return
		setIssue(undefined)
		keys.stop()
		askedEdit.current = keys.edit()
		if (!liveAsk) return question.ask(draft)
		inFlight.current = true
		setLiveQuestion(true)
		try {
			if (await voice.ask(draft)) setEditor((value) => (value === editor ? emptyDraft : value))
		} finally {
			inFlight.current = false
			setLiveQuestion(false)
		}
	}
	const cancelQuestion = liveQuestion ? voice.cancel : question.cancel
	/** A task runs or waits for a yes. */
	const running = !!(state?.running || state?.approval)
	// Voice is on: hearing, muted or paused, also while its connection is opened again.
	const voiceOn = dictating && (voice.phase === 'listening' || reconnecting)
	// One control ends the work, the voice and the screen sharing, and says which of them there are.
	const stopLabel = liveQuestion
		? 'Cancel question, voice and screen sharing'
		: asking
			? 'Cancel screen question'
			: // A dictation that sends once has its one square on the microphone, and Escape drops it.
				!dictating || !continuous
				? 'Stop task'
				: voice.sharingScreen
					? running
						? 'Stop task, voice and screen sharing'
						: 'Stop voice and screen sharing'
					: running
						? 'Stop task and voice'
						: 'Stop voice'
	const stopEverything = () => {
		if (asking) cancelQuestion()
		if (dictating) voice.cancel()
		if (running) api.stop()
	}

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
		if (canType && !queueVisible) input.current?.focus()
	}, [busy, canType, continuous, voice.cancel, queueVisible])

	useEffect(() => {
		const hide = () => {
			voice.cancel()
			question.cancel()
		}
		const visibility = () => {
			if (document.hidden) hide()
			else if (canType && !queueVisible) input.current?.focus()
		}
		const key = (event: KeyboardEvent) => {
			// Mute and unmute, where the voice goes on after it.
			const mutes =
				(event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'm'
			if (mutes && continuous && voiceOn && !event.repeat) {
				event.preventDefault()
				void voice.toggle()
				return
			}
			if (event.key !== 'Escape' || event.isComposing) return
			event.preventDefault()
			// Escape during a countdown or an attempt ends voice and everything it holds.
			if (reconnecting) {
				voice.cancel()
				if (running) api.stop()
				return
			}
			if (asking) return cancelQuestion()
			if (chooseVoice) {
				setChooseVoice(false)
				return
			}
			if (askScreens) {
				setAskScreens(undefined)
				return
			}
			if (queueVisible && !busy) {
				dispatch({ type: 'toggle' })
				return
			}
			// While a screen is shared the host counts Escape itself, here as anywhere: acting on it here
			// too would end voice and take the drawings away on one press.
			if (escapeWatched && voice.sharingScreen) return
			if (busy) {
				voice.cancel()
				api.stop()
			} else if (dictating) voice.cancel()
			else if (!sending) api.close()
		}
		document.addEventListener('visibilitychange', visibility)
		window.addEventListener('pagehide', hide)
		window.addEventListener('keydown', key)
		return () => {
			document.removeEventListener('visibilitychange', visibility)
			window.removeEventListener('pagehide', hide)
			window.removeEventListener('keydown', key)
		}
	}, [
		api,
		busy,
		sending,
		dictating,
		canType,
		voice.cancel,
		asking,
		cancelQuestion,
		question.cancel,
		chooseVoice,
		askScreens,
		queueVisible,
		dispatch,
		reconnecting,
		escapeWatched,
		voice.sharingScreen,
		continuous,
		voice.toggle,
		running,
		voiceOn,
	])

	// The sharing indicator carries the stream state. Keep one stable label
	// while a question or task passes between the peer and the operator.
	const step = state?.step?.trim()
	const preparing = step === 'Preparing…' || step === 'Starting the computer helper'
	const listening = voice.phase === 'listening' && !busy && !sending
	const liveAudio = voice.sharingScreen && listening && !muted
	// A question of the app's own stays in front of the service's check.
	const checking = !!state?.checking && !state.approval
	const reconnectStatus = reconnect ? `Reconnecting in ${reconnect} s` : 'Reconnecting'
	// Never a line for each step: the model's name for its work, or a plain state.
	const stopHint = !focused && state?.stopKeys ? `${state.stopKeys} to stop` : undefined
	const work = state?.paused ? step || 'Paused' : state?.title || stopHint || 'Working…'
	// A live session also works with no task running: its name for the work shows all the same.
	const liveWork = state?.title ? [state.title, stopHint].filter(Boolean).join(' · ') : undefined
	const shown = activity === 'screenStalled' && !longGap ? undefined : activity
	// Nothing of the screen goes out while an application on the Denied apps list is showing.
	const hidden = voice.hidden ?? question.hidden
	const hiddenStatus = hidden
		? hidden.app
			? `Screen hidden: ${hidden.app}`
			: 'Screen hidden'
		: undefined
	const hiddenNote = hidden
		? hidden.app
			? `Your screen is not sent while ${hidden.app} is showing. Close, hide or minimise it.`
			: hidden.still
				? 'Your screen is sent again as soon as something on it changes. Move the pointer.'
				: 'Your screen is not sent: Namzu cannot read your Denied apps or which apps are showing. Stop sharing and try again.'
		: undefined
	const liveStatus =
		shown === 'stalled' || shown === 'screenStalled'
			? activityStatus[shown]
			: (liveWork ?? (shown ? activityStatus[shown] : 'Listening'))
	const status = reconnecting
		? `${reconnectStatus}… Esc to stop`
		: checking
			? 'Checking safety…'
			: state?.approval && !asking
				? 'Waiting for permission'
				: hiddenStatus && !paused
					? hiddenStatus
					: asking
						? 'Working…'
						: busy
							? work
							: sending && !liveTyping
								? 'Sending…'
								: paused
									? pausedLabel
									: continuous && voice.phase === 'listening'
										? muted
											? shown === 'stalled' || shown === 'screenStalled'
												? activityStatus[shown]
												: (liveWork ?? 'Microphone muted')
											: voice.sharingScreen
												? liveStatus
												: 'Listening'
										: voice.phase === 'starting' && voice.sharingScreen
											? 'Starting voice…'
											: voiceStatus[voice.phase]
	// Keep the same native editor focused while the label occupies its space.
	// Typing a correction replaces the label without intercepting keys or IME.
	const notch = state?.notch
	const showStatus = !!status && (!draft || !canType)
	const detail = busy && preparing && !state?.approval ? step : status
	const statusTitle = hiddenNote ?? (busy && state?.app ? `${state.app} · ${detail}` : detail)
	const screens = state?.screens ?? 1
	const sharedScreens = state?.sharedScreens ?? 1
	/** What a share of the screen sends now, in words. */
	const displayed =
		sharedScreens < 2
			? 'your entire display'
			: sharedScreens < screens
				? `${sharedScreens} of your ${screens} screens`
				: 'all your screens'
	/** What the next one would send. */
	const toShare =
		screens > 1 && state?.shareScreens === 'all' ? 'all your screens' : 'your entire display'
	/** What was said about the other screens can be changed with one press. */
	const changeScreens = () => {
		const next = state?.shareScreens === 'all' ? 'one' : 'all'
		answeredScreens.current = next
		api.chooseScreens?.(next)
	}
	const sharing = hiddenNote
		? hiddenNote
		: question.phase
			? question.phase === 'starting'
				? 'Starting display sharing with ChatGPT…'
				: 'Sharing your entire display with ChatGPT'
			: voice.sharingScreen
				? // Only while the next attempt is waited for: an attempt sends again before it is over.
					reconnect
					? 'Display and microphone stay on. Nothing is sent until voice reconnects.'
					: voice.phase === 'starting'
						? 'Starting display and microphone sharing with ChatGPT…'
						: paused
							? `Sharing ${displayed} with ChatGPT. ${pausedLabel}.`
							: muted
								? `Sharing ${displayed} with ChatGPT. Microphone muted.`
								: `Sharing ${displayed} and microphone with ChatGPT`
				: undefined
	/** What the microphone shows, one look each. */
	const microphoneState = !dictating
		? 'off'
		: voice.phase === 'transcribing' || (voice.phase === 'starting' && !reconnecting)
			? 'starting'
			: muted
				? 'muted'
				: paused || reconnecting
					? 'paused'
					: 'hearing'
	const mic =
		microphoneState === 'off'
			? !continuous
				? voiceLabels.off
				: shareScreenAvailable && chooseSource
					? 'Choose voice input'
					: sharesScreen
						? 'Start listening and screen sharing'
						: 'Start listening. Send after a pause.'
			: microphoneState === 'starting'
				? voice.phase === 'transcribing'
					? voiceLabels.transcribing
					: voice.sharingScreen
						? 'Cancel starting voice and screen sharing'
						: voiceLabels.starting
				: !continuous
					? voiceLabels.listening
					: muted
						? 'Unmute microphone'
						: 'Mute microphone'
	const muteKeys = /Mac/.test(navigator.platform) ? '⌘⇧M' : 'Ctrl+Shift+M'
	const mutable = continuous && voiceOn
	/** Dictation that sends once: the microphone itself is its square, which finishes and sends. */
	const finishes = !continuous && dictating && microphoneState !== 'starting'
	// Of the voices only the subscription's takes words beside a draft. The others would hear them and
	// ask to have them repeated, so they are not started over one.
	const draftInTheWay = !dictating && !busy && !!draft && !(liveChoice && source === 'plan')
	const heard = muted
		? 'Microphone muted'
		: reconnecting
			? 'Reconnecting'
			: paused
				? pausedLabel
				: liveAudio && activity === 'audio'
					? 'Audio detected'
					: 'Microphone on'
	const microphone = (
		<button
			type="button"
			aria-label={mic}
			aria-pressed={dictating && !muted && microphoneState !== 'starting'}
			title={mutable ? `${heard} · ${mic} (${muteKeys})` : mic}
			aria-keyshortcuts={mutable ? 'Meta+Shift+M Control+Shift+M' : undefined}
			className="control-action control-mic"
			data-voice={microphoneState}
			data-audio={voice.sharingScreen ? activity === 'audio' : undefined}
			data-active={microphoneState === 'hearing'}
			disabled={!state || (sending && !voice.sharingScreen)}
			onClick={() => {
				setIssue(undefined)
				if (microphoneState === 'starting') return voice.cancel()
				if (dictating) {
					void voice.toggle()
					return
				}
				if (chooseSource) {
					setChooseVoice(!chooseVoice)
					return
				}
				startVoice(liveChoice && source === 'plan' ? 'plan' : 'local', sharesScreen)
			}}
		>
			{microphoneState === 'starting' ? (
				<Loader className="size-4 motion-safe:animate-spin" aria-hidden="true" />
			) : finishes ? (
				<span className="control-square" aria-hidden="true" />
			) : microphoneState === 'muted' ? (
				<MicOff className="size-4" aria-hidden="true" />
			) : microphoneState === 'hearing' ? (
				<AudioLines className="control-wave size-4" aria-hidden="true" />
			) : (
				<MicrophoneIcon className="size-4" aria-hidden="true" />
			)}
		</button>
	)
	const close = (
		<button
			type="button"
			aria-label="Close Computer Use"
			title="Close Computer Use"
			className="control-close"
			onClick={() => {
				voice.cancel()
				question.cancel()
				// The window goes with the sound it is making, so it waits for its end.
				const wait = voice.cueLeft?.() ?? 0
				if (wait) setTimeout(() => api.close(), wait)
				else api.close()
			}}
		>
			<XIcon className="size-4" aria-hidden="true" />
		</button>
	)
	const taskError = state?.error
	useEffect(() => {
		if (!taskError) setDismissedError(undefined)
	}, [taskError])
	const retry = issue?.voice && !issue.setup ? lastVoice.current : undefined
	const transientIssue =
		issue && issue.message !== taskError && !(issue.sendFailed && taskError) ? issue : undefined
	const working =
		asking ||
		(!!state?.running &&
			!state.paused &&
			!state.approval &&
			!state.error &&
			!state.result &&
			!issue)
	const compactStatus = reconnecting
		? reconnect
			? `Retry in ${reconnect} s`
			: 'Reconnecting…'
		: checking
			? 'Checking…'
			: hiddenStatus && status === hiddenStatus
				? 'Screen hidden'
				: working
					? 'Working…'
					: status === 'Microphone muted'
						? 'Muted'
						: status === 'Voice paused'
							? 'Paused'
							: status === 'Waiting for the microphone'
								? 'Mic waiting'
								: status === 'Starting voice…' || status === voiceStatus.starting
									? 'Starting…'
									: status === activityStatus.screenStalled
										? 'Screen delayed'
										: status === activityStatus.stalled
											? 'Restart voice'
											: status
	const notchStyle = notch
		? ({
				'--notch-width': `${notch.width}px`,
				'--notch-height': `${notch.height}px`,
			} as CSSProperties)
		: undefined

	const mark = busy && (
		<svg className="control-mark" data-working={working} viewBox="0 0 64 64" aria-hidden="true">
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
				className="control-mark-shape"
				d="M32 3 C38 3 42 6 45 11 C54 10 59 17 57 25 C56 28 56 30 58 34 C61 43 55 51 46 52 C42 59 38 61 32 61 C26 61 22 59 18 52 C9 51 3 43 6 34 C8 30 8 28 7 25 C5 17 10 10 19 11 C22 6 26 3 32 3 Z"
				fill="url(#bar-color)"
				stroke="url(#bar-edge)"
				strokeWidth="1.5"
			/>
			<path
				d="M23 42 V22 L41 42 V22"
				fill="none"
				stroke="#133f68"
				strokeWidth="5"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	)

	// Beside a draft's buttons there is no room for the badges right of the camera.
	const badgesLeft = !!notch && canSend && !busy
	const fullAccessBadge = state?.fullAccess === true && (
		<span
			className="control-full-access"
			role="img"
			aria-label="Full access is on"
			title="Full access is on"
		>
			<TriangleAlertIcon width={14} height={14} />
		</span>
	)
	const sharingBadge = sharing && (
		<span className="control-screen-sharing" role="img" aria-label={sharing} title={sharing}>
			<ScreenShare size={14} aria-hidden="true" />
		</span>
	)

	return (
		<main
			ref={bar}
			className="control-bar"
			data-busy={busy}
			data-docked={state?.docked === true}
			data-notch={notch ? 'true' : undefined}
			style={notchStyle}
			aria-label="Computer Use"
		>
			{!notch && mark}
			<div className="control-pill">
				<div className="control-primary">
					{notch && close}
					{notch && mark}
					{showStatus && (
						<output
							className="control-status"
							title={statusTitle}
							data-listening={listening && !paused && !muted}
							data-working={working}
						>
							<span>{notch ? compactStatus : status}</span>
						</output>
					)}
					<textarea
						ref={input}
						rows={1}
						hidden={showStatus && !canType}
						data-over-status={showStatus && canType ? 'true' : undefined}
						disabled={!canType}
						aria-label={
							busy ? 'Correct or stop this task' : status ? 'Type a request' : 'Control computer'
						}
						placeholder={status ? undefined : continuous ? 'Speak or type' : 'Control computer'}
						title={showStatus && canType ? statusTitle : undefined}
						maxLength={limit}
						value={draft}
						onChange={(event) => {
							setEditor({ text: event.target.value, typed: true })
							setIssue((value) => (value?.voice ? value : undefined))
							keys.typed(event.target.value)
						}}
						onCompositionStart={(event) => keys.compose(true, event.currentTarget.value)}
						onCompositionEnd={(event) => keys.compose(false, event.currentTarget.value)}
						onBlur={keys.stop}
						onKeyDown={(event) => {
							if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
							event.preventDefault()
							if (canSend) void send(draft)
						}}
					/>
					{badgesLeft && fullAccessBadge}
					{badgesLeft && sharingBadge}
				</div>
				<div className="control-actions">
					{!notch && close}
					{!badgesLeft && fullAccessBadge}
					{queueAvailable && <QueueToggle {...tasks} />}
					{!badgesLeft && sharingBadge}
					{api.history && !busy && !dictating && !asking && !reconnecting && !draft && (
						<button
							type="button"
							aria-label="History"
							title="History of requests, answers and steps"
							className="control-action"
							onClick={() => api.history?.()}
						>
							<History size={16} aria-hidden="true" />
						</button>
					)}
					{canAsk && (
						<button
							type="button"
							aria-label="Ask about screen"
							title={
								liveAsk
									? 'Ask in this live session · Uses the display already shared. Microphone stays on.'
									: 'Ask about screen · Shares your entire display with ChatGPT for this question. No microphone.'
							}
							className="control-action"
							onClick={() => void ask()}
						>
							<ScreenShare size={16} aria-hidden="true" />
						</button>
					)}
					{canSend && !busy && !reconnecting && (
						<button
							type="button"
							aria-label="Send request"
							title="Send request"
							className="control-action control-send"
							onClick={() => void send(draft)}
						>
							<ArrowUpIcon className="size-4" aria-hidden="true" />
						</button>
					)}
					{/* Always in this order at the end: the microphone, then the one stop. */}
					{(dictating || (!asking && (!busy || continuous))) && !draftInTheWay && microphone}
					{(busy || (voiceOn && continuous)) && (
						<button
							type="button"
							className="control-action control-stop"
							aria-label={stopLabel}
							title={stopLabel}
							onClick={stopEverything}
						>
							<span className="control-square" aria-hidden="true" />
						</button>
					)}
				</div>
			</div>
			<div className="control-notes" aria-live="polite">
				{chooseVoice && (
					<section className="control-note" aria-label="Voice input source">
						<h2>Choose voice input</h2>
						<p>
							{shareScreenAvailable && chooseVoice !== 'key'
								? `Subscription shares ${toShare}, including everything visible, and your microphone live with ChatGPT. Muting stops your voice. The display is shared until voice ends: when you press Stop, or by itself once you have muted and nothing is left to do.`
								: 'Subscription sends microphone audio to ChatGPT.'}
							{shareScreenAvailable &&
								chooseVoice !== 'key' &&
								state?.fullAccess &&
								' Full access is on. Spoken tasks can run immediately.'}
						</p>
						<p>On this device uses a downloaded speech model. Tasks use your selected model.</p>
						<div className="control-choices">
							<button type="button" onClick={() => setChooseVoice(false)}>
								Cancel
							</button>
							<button type="button" onClick={() => startVoice('local')}>
								On this device
							</button>
							<button
								type="button"
								onClick={() => {
									const byKey = chooseVoice === 'key'
									startVoice('plan', !byKey && shareScreenAvailable)
									// The screen is offered next, as after the key with a voice already chosen.
									if (byKey) setOfferShare(true)
								}}
							>
								Subscription
							</button>
						</div>
					</section>
				)}
				{offerShare &&
					dictating &&
					!voice.sharingScreen &&
					shareScreenAvailable &&
					!busy &&
					!reconnecting && (
						<section className="control-note" aria-label="Screen sharing">
							<p>
								{`Voice is on without your screen. Share screen sends ${toShare} to ChatGPT.`}
								{state?.fullAccess && ' Full access is on. Spoken tasks can run immediately.'}
							</p>
							<div className="control-choices">
								<button
									type="button"
									onClick={() => {
										setOfferShare(false)
										api.voiceShareDeclined?.()
									}}
								>
									Not now
								</button>
								<button
									type="button"
									onClick={() => {
										// Sharing opens a new voice; a muted microphone stays muted in it. Where
										// the other screens are still to be spoken of, voice stays on until then.
										const keepMuted = muted
										const asked = (state?.screens ?? 1) > 1 && !state?.shareScreens
										if (!asked || answeredScreens.current) voice.cancel()
										startVoice('plan', true, keepMuted, true)
									}}
								>
									Share screen
								</button>
							</div>
						</section>
					)}
				{askScreens && (
					<section className="control-note" aria-label="Other screens">
						<h2>Share your other screens too?</h2>
						<p>
							{`You have ${state?.screens} screens. With all of them shared, the one you are working on is sent large and the others as small pictures, so your other screens are sent to ChatGPT too.`}
						</p>
						<div className="control-choices">
							<button type="button" onClick={() => setAskScreens(undefined)}>
								Cancel
							</button>
							<button type="button" onClick={() => chooseScreens('one')}>
								This screen only
							</button>
							<button type="button" onClick={() => chooseScreens('all')}>
								All screens
							</button>
						</div>
					</section>
				)}
				{voice.sharingScreen &&
					voice.phase === 'listening' &&
					(state?.screens ?? 1) > 1 &&
					!!api.chooseScreens && (
						<div className="control-source">
							<p>
								<span>
									{sharedScreens > 1
										? `Sharing ${displayed}.`
										: state?.shareScreens === 'all'
											? 'Sharing this screen only. The others come with the next start.'
											: 'Sharing this screen only.'}
								</span>
								<button type="button" onClick={changeScreens}>
									{state?.shareScreens === 'all' ? 'This screen only' : 'Share all next time'}
								</button>
							</p>
						</div>
					)}
				{!dictating &&
					!chooseVoice &&
					!askScreens &&
					liveChoice &&
					source &&
					!asking &&
					!reconnecting && (
						<div className="control-source">
							<p>
								<span>
									{source === 'local'
										? 'On this device: microphone only, no live screen.'
										: sharesScreen
											? `Subscription shares ${toShare} and your microphone with ChatGPT.`
											: 'Subscription sends your microphone to ChatGPT, not your screen.'}{' '}
									Full access is {state?.fullAccess ? 'on' : 'off'}.
								</span>
								{sharesScreen && screens > 1 && state?.shareScreens && !!api.chooseScreens && (
									<button type="button" onClick={changeScreens}>
										{state.shareScreens === 'all' ? 'This screen only' : 'All screens'}
									</button>
								)}
								<button
									type="button"
									aria-label="Change voice input"
									onClick={() => setChooseVoice(true)}
								>
									Change
								</button>
							</p>
						</div>
					)}
				{state?.fullAccess && !(liveChoice && source) && !dictating && !chooseVoice && !busy && (
					// Said before a task is given, also where no voice source line says it.
					<div className="control-source">
						<p>
							<span>
								Full access is on. Tasks here ask only before sending, deleting or paying.
							</span>
						</p>
					</div>
				)}
				{state?.firstTry &&
					canType &&
					!draft &&
					!busy &&
					!dictating &&
					!chooseVoice &&
					!askScreens &&
					!queueVisible &&
					!transientIssue &&
					!state.result &&
					!state.error && (
						<section className="control-note" aria-label="Things to try">
							<p>Try asking for one of these. Nothing is sent until you send it.</p>
							<div className="control-choices control-examples">
								{examples.map((example) => (
									<button
										key={example}
										type="button"
										onClick={() => {
											setEditor({ text: example, typed: true })
											input.current?.focus()
										}}
									>
										{example}
									</button>
								))}
							</div>
						</section>
					)}
				{state?.approval && (
					<ControlBarApproval key={state.approval.id} approval={state.approval} api={api} />
				)}
				{state?.blocked && (
					<ControlBarBlocked
						key={state.blocked.id}
						blocked={state.blocked}
						approve={async (id) => {
							const sent = (await voice.approve?.(id).catch(() => false)) === true
							api.screenVoiceBlocked?.(id, sent ? 'sent' : 'unsent')
							return sent
						}}
						dismiss={(id) => api.screenVoiceBlocked?.(id, 'dismissed')}
					/>
				)}
				{queueVisible && (
					<ControlTaskQueue
						{...tasks}
						ready={available && !draft && (!dictating || continuous)}
						sending={sending}
						start={send}
						onTyping={keys.typed}
						onComposing={keys.compose}
					/>
				)}
				{taskError === TASK_STOPPED && (
					<TemporaryControlNote label="Task notice" durationMs={3200} paused={state?.running}>
						<section className="control-note">
							<p role="alert">{taskError}</p>
						</section>
					</TemporaryControlNote>
				)}
				{taskError && taskError !== TASK_STOPPED && taskError !== dismissedError && (
					// What went wrong stays until it is read: dismissed, or replaced by new work.
					<section className="control-note" aria-label="Task notice">
						<p role="alert">{taskError}</p>
						<div className="control-choices">
							<button type="button" onClick={() => setDismissedError(taskError)}>
								Dismiss
							</button>
						</div>
					</section>
				)}
				{transientIssue?.message === BAR_VOICE_MESSAGES.screenAccess && api.screenAccess ? (
					<ControlBarAccess api={api} dismiss={() => setIssue(undefined)} />
				) : transientIssue?.repeat ? (
					<TemporaryControlNote key={transientIssue.repeat} label="Notice" durationMs={3200}>
						<section className="control-note">
							<p role="alert">{transientIssue.message}</p>
						</section>
					</TemporaryControlNote>
				) : (
					transientIssue && (
						<section className="control-note" aria-label="Notice">
							<p role="alert">{transientIssue.message}</p>
							{transientIssue.setup && (
								<button type="button" className="control-link" onClick={() => api.settings()}>
									Open Voice settings
								</button>
							)}
							<div className="control-choices">
								{(transientIssue.message === BAR_VOICE_MESSAGES.accessibility ||
									transientIssue.message === BAR_VOICE_MESSAGES.deviceControl) &&
									api.macHelperAction && (
										<button
											type="button"
											onClick={() => void api.macHelperAction?.('accessibility').catch(() => {})}
										>
											Open Settings
										</button>
									)}
								{transientIssue.message === BAR_VOICE_MESSAGES.microphone &&
									api.microphoneSettings && (
										<button type="button" onClick={() => api.microphoneSettings?.()}>
											Open Settings
										</button>
									)}
								{transientIssue.message === BAR_VOICE_MESSAGES.planAccount && (
									<button type="button" onClick={() => api.settings()}>
										Sign In
									</button>
								)}
								{retry && (
									<button type="button" onClick={() => startVoice(retry.mode, retry.withScreen)}>
										Retry
									</button>
								)}
								<button type="button" onClick={() => setIssue(undefined)}>
									Dismiss
								</button>
							</div>
						</section>
					)
				)}
				{state?.voiceWarning && state.voiceWarning.id !== dismissedWarning && (
					// About something that may already have happened: it stays, also beside a card.
					<section className="control-note" aria-label="Voice warning">
						<p role="alert">{state.voiceWarning.text}</p>
						<div className="control-choices">
							<button type="button" onClick={() => setDismissedWarning(state.voiceWarning?.id)}>
								Dismiss
							</button>
						</div>
					</section>
				)}
				{/* Under a card of the voice session too: what answers a question about it. */}
				{state?.voiceNote && !state.error && !sending && (
					<TemporaryControlNote key={state.voiceNote.id} label="Voice reply" durationMs={10000}>
						<ControlBarReply text={state.voiceNote.text} />
					</TemporaryControlNote>
				)}
				{!busy && !sending && state?.result && (
					// The task's answer or question stays until the person's next request.
					<div key={state.replyId ?? state.result} hidden={!!chooseVoice || !!draft}>
						<ControlBarReply text={state.result} />
					</div>
				)}
				{state && api.macHelperPermissions && (
					// A refusal by macOS reads the permissions again at once and shows them, also during work.
					<div hidden={(busy || sending) && !state.helperNeeded}>
						<MacHelperCard key={state.helperNeeded ?? 0} api={api} placement="chat" />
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
