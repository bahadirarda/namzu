import { Menu } from '@base-ui/react/menu'
import type { VoiceInputWay } from '../shared/voice-input-protocol.js'
import { CheckIcon, ChevronDownIcon, MicrophoneIcon, XIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { floatingPadding } from './ui/floating.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import type { LocalListeningSnapshot } from './use-local-listening.js'
import type { VoiceInputControls, VoiceMicPhase } from './use-voice-input.js'
import './menu.css'
import './voice-input.css'

/** Why the microphone button cannot be used right now, in a sentence that says what to do. */
export const MIC_NEEDS_DOWNLOAD = 'Voice input needs a one-time download. Open Settings to get it.'
export const MIC_NEEDS_CONVERSATION = 'Send a first message to use voice input.'

export interface MicPresentation {
	label: string
	/** When set the button is unavailable and this says why. */
	reason?: string
	/** Pressing the unavailable button opens the voice input settings. */
	opensSettings: boolean
	phase: VoiceMicPhase
	pressed: boolean
}

const PHASE_STATUS: Record<Exclude<VoiceMicPhase, 'off'>, string> = {
	starting: 'Starting the microphone…',
	listening: 'Listening. Say “dur” to stop a reply.',
	hearing: 'Hearing you…',
	transcribing: 'Writing down what you said…',
}

/** A dictation sends nothing and takes no spoken command, so its line offers none. */
function phaseStatus(phase: Exclude<VoiceMicPhase, 'off'>, way: VoiceInputWay | undefined): string {
	return phase === 'listening' && way !== 'hands-free' ? 'Listening…' : PHASE_STATUS[phase]
}

const WAYS: readonly { value: VoiceInputWay; label: string }[] = [
	{ value: 'dictate', label: 'Dictation' },
	{ value: 'hands-free', label: 'Hands-free' },
]

export function micPresentation(input: {
	voice: Pick<VoiceInputControls, 'phase' | 'way'>
	engine: Pick<LocalListeningSnapshot, 'state' | 'loading'>
	hasConversation: boolean
}): MicPresentation {
	const { phase } = input.voice
	if (phase !== 'off')
		return {
			label: 'Turn off voice input',
			phase,
			pressed: true,
			opensSettings: false,
		}
	if (input.engine.loading && !input.engine.state)
		return {
			label: 'Voice input',
			reason: 'Checking voice input…',
			phase,
			pressed: false,
			opensSettings: false,
		}
	if (input.engine.state?.installation !== 'ready')
		return {
			label: 'Voice input',
			reason: MIC_NEEDS_DOWNLOAD,
			phase,
			pressed: false,
			opensSettings: true,
		}
	// A dictation writes into the box, which is there before the first message.
	if (input.voice.way === 'hands-free' && !input.hasConversation)
		return {
			label: 'Voice input',
			reason: MIC_NEEDS_CONVERSATION,
			phase,
			pressed: false,
			opensSettings: false,
		}
	return { label: 'Turn on voice input', phase, pressed: false, opensSettings: false }
}

/** Whether pressing the microphone would start listening right now (a shortcut asks the same). */
export function micAvailable(input: {
	voice: Pick<VoiceInputControls, 'phase' | 'supported' | 'way'>
	engine: Pick<LocalListeningSnapshot, 'state' | 'loading' | 'supported'>
	hasConversation: boolean
}): boolean {
	if (!input.voice.supported || !input.engine.supported) return false
	return micPresentation(input).reason === undefined
}

/** A quiet icon in the composer, shown once voice input is set up: off, starting, listening, hearing speech, or writing it down. */
export function VoiceMicButton({
	voice,
	engine,
	hasConversation,
	onOpenSettings,
}: {
	voice: VoiceInputControls
	engine: Pick<LocalListeningSnapshot, 'state' | 'loading' | 'supported'>
	hasConversation: boolean
	onOpenSettings(): void
}) {
	if (!voice.supported || !engine.supported) return null
	// Until voice input has been downloaded the composer has no microphone: Settings, under Voice, is
	// where that is done, and the button appears once it is. A session already listening keeps it.
	if (voice.phase === 'off' && engine.state?.installation !== 'ready') return null
	const view = micPresentation({ voice, engine, hasConversation })
	const unavailable = view.reason !== undefined
	const tip =
		view.reason ?? (view.phase === 'off' ? view.label : phaseStatus(view.phase, voice.way))
	return (
		<>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							type="button"
							size="icon-xs"
							variant="ghost-muted"
							className="voice-mic"
							data-phase={view.phase}
							aria-label={unavailable ? `${view.label}. ${view.reason}` : view.label}
							aria-pressed={view.pressed}
							aria-disabled={unavailable}
							onClick={() => {
								if (unavailable) {
									if (view.opensSettings) onOpenSettings()
									return
								}
								voice.toggle()
							}}
						/>
					}
				>
					<MicrophoneIcon aria-hidden="true" />
					{view.phase !== 'off' && <span className="voice-mic-dot" aria-hidden="true" />}
				</TooltipTrigger>
				<TooltipPopup>{tip}</TooltipPopup>
			</Tooltip>
			<VoiceWayMenu voice={voice} />
		</>
	)
}

/** The small arrow beside the microphone: whether it writes into the box or sends at each pause. */
function VoiceWayMenu({ voice }: { voice: VoiceInputControls }) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<Button
						type="button"
						size="icon-xs"
						variant="ghost-muted"
						className="voice-way"
						aria-label="Voice input mode"
					/>
				}
			>
				<ChevronDownIcon aria-hidden="true" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner
					className="conversation-actions-positioner"
					side="top"
					align="end"
					sideOffset={MENU_OFFSET}
					collisionPadding={floatingPadding(8)}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label="Voice input mode">
						<Menu.RadioGroup
							value={voice.way ?? 'dictate'}
							onValueChange={(way) => voice.choose(way as VoiceInputWay)}
						>
							{WAYS.map((way) => (
								<Menu.RadioItem
									key={way.value}
									value={way.value}
									className="conversation-actions-item"
									closeOnClick
								>
									<span className="menu-label">{way.label}</span>
									{/* Kept on every row: a row's last span is where its check stands. */}
									<Menu.RadioItemIndicator keepMounted className="voice-way-check">
										<CheckIcon aria-hidden="true" />
									</Menu.RadioItemIndicator>
								</Menu.RadioItem>
							))}
						</Menu.RadioGroup>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}

/** The always-visible listening line, and any plain message about what just happened. */
export function VoiceInputStatus({ voice }: { voice: VoiceInputControls }) {
	if (!voice.supported) return null
	const listening = voice.phase !== 'off'
	if (!listening && !voice.notice) return null
	return (
		<div className="voice-input-status">
			{listening && voice.phase !== 'off' && (
				<output className="voice-listening">{phaseStatus(voice.phase, voice.way)}</output>
			)}
			{voice.notice && (
				<output className="voice-notice" data-kind={voice.notice.kind}>
					<span>
						{voice.notice.text}
						{voice.notice.heard && <q>{voice.notice.heard}</q>}
					</span>
					{voice.notice.settings && (
						<Button
							type="button"
							size="xs"
							variant="outline"
							onClick={voice.openMicrophoneSettings}
						>
							Open Settings
						</Button>
					)}
					<Button
						type="button"
						size="icon-xs"
						variant="ghost-muted"
						className="voice-notice-close"
						aria-label="Dismiss"
						onClick={voice.dismissNotice}
					>
						<XIcon />
					</Button>
				</output>
			)}
		</div>
	)
}
