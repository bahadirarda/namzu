import { useEffect, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type { DesktopSettings } from '../shared/settings-protocol.js'
import { shortcutLabel } from '../shared/shortcuts.js'
import { computerUseEnabled, confirmationCopy } from './config-settings-model.js'
import { MacHelperCard } from './mac-helper-card.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import { useConfigSettings } from './use-config-settings.js'
import { useDesktopSettings } from './use-desktop-settings.js'
import { useOsState } from './use-os-state.js'
import { failureKind } from './voice-capture.js'
import './first-run.css'

type Api = Pick<
	DesktopApi,
	| 'settings'
	| 'setSettings'
	| 'onEvent'
	| 'configSettings'
	| 'setConfigSetting'
	| 'macHelperPermissions'
	| 'macHelperAction'
	| 'openMicrophoneSettings'
	| 'openChat'
	| 'openControlBar'
	| 'osState'
	| 'takePendingEntries'
>

const COMPUTER_USE = 'computerUse.enabled'

/** What `attentionSignals` does here (`main/attention-signals.ts`), named as this system names it. */
export function attentionCopy(platform: string): { name: string; does: string } {
	if (/Mac/.test(platform))
		return {
			name: 'Dock badge and bounce',
			does: 'Show a count on the Dock icon and bounce it when a conversation needs you.',
		}
	if (/Win/.test(platform))
		return {
			name: 'Taskbar badge and flash',
			does: 'Show a count on the taskbar icon and flash it when a conversation needs you.',
		}
	return {
		name: 'Icon badge',
		does: 'Show a count on the app icon when a conversation needs you.',
	}
}

/**
 * What follows turning computer use on: the microphone, the key and a first try. Each is offered and
 * none happens by itself; leaving any of them, or all, keeps computer use on.
 */
function ComputerUseSteps({
	api,
	settings,
	target,
	takesShortcut,
}: {
	api: Api
	settings?: DesktopSettings
	/** The project and conversation in front, for the bar to open on, where there are any. */
	target?: { projectId?: string; sessionId?: string }
	/** No app window is there to take the Computer Use shortcut: these steps do. */
	takesShortcut?: boolean
}) {
	const [microphone, setMicrophone] = useState<'asking' | 'allowed' | 'refused' | 'unopened'>()
	const [problem, setProblem] = useState<string>()
	const [opened, setOpened] = useState(false)
	const os = useOsState(api)
	const platform = typeof navigator === 'undefined' ? '' : navigator.platform
	const mac = /Mac/.test(platform)
	const windows = /Win/.test(platform)
	// The key that opens the bar is the Mac's; elsewhere the one that starts talking to it.
	const keys = mac ? settings?.controlBarShortcut : settings?.controlVoiceShortcut
	// Whether the system really holds that key now. Undefined until it has answered.
	const held = os?.shortcuts?.[mac ? 'controlBar' : 'controlVoice']
	/** Opens a microphone only so that the system asks now: nothing is listened to. */
	const allow = async () => {
		setMicrophone('asking')
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
			for (const track of stream.getTracks()) track.stop()
			setMicrophone('allowed')
		} catch (error) {
			setMicrophone(failureKind(error) === 'denied' ? 'refused' : 'unopened')
		}
	}
	const failed = microphone === 'refused' || microphone === 'unopened'
	const openSettings = microphone === 'refused' ? api.openMicrophoneSettings : undefined
	/** Back from the system's page, the microphone can be asked for again. */
	const toSettings = () => {
		window.addEventListener('focus', () => setMicrophone(undefined), { once: true })
		void openSettings?.()
	}
	// A conversation without a project is enough for the bar, so this works on a new computer.
	const open = async () => {
		setProblem(undefined)
		try {
			const projectId = target?.projectId ?? (await api.openChat?.())?.id
			if (!projectId) return
			await api.openControlBar?.(projectId, target?.projectId ? target.sessionId : undefined)
			setOpened(true)
		} catch {
			setProblem('Could not open the bar. Try again.')
		}
	}
	// The shortcut, pressed while there is no bar, leaves its request for the app window. On the
	// first-run page nothing else would read it, so the bar is opened from here.
	const pressed = useRef(open)
	pressed.current = open
	useEffect(() => {
		if (!takesShortcut) return
		const take = () =>
			void api.takePendingEntries?.('computerUse').then(
				(pending) => pending?.computerUse && pressed.current(),
				() => undefined,
			)
		take()
		return api.onEvent?.((event) => {
			if (event.kind === 'pending-entry') take()
		})
	}, [api, takesShortcut])
	return (
		<>
			{api.openControlBar && (
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Microphone</span>
						<span className="first-run-detail" aria-live="polite">
							{microphone === 'allowed'
								? 'The microphone can be used.'
								: failed
									? 'No microphone could be opened. Check microphone access in your system settings, or go on without voice and type.'
									: 'For talking to the bar. Without it you type instead.'}
						</span>
					</span>
					{openSettings ? (
						<Button size="xs" variant="outline" onClick={toSettings}>
							Open Settings
						</Button>
					) : (
						microphone !== 'allowed' && (
							<Button
								size="xs"
								variant="outline"
								disabled={microphone === 'asking'}
								onClick={() => void allow()}
							>
								{failed ? 'Try again' : 'Allow microphone'}
							</Button>
						)
					)}
				</div>
			)}
			{(mac || windows) && settings && (!keys || held) && (
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Shortcut</span>
						<span className="first-run-detail" aria-live="polite">
							{!keys
								? `Off. A key set in Settings, under Keyboard, ${mac ? 'opens the bar' : 'opens the bar and starts the microphone'} from anywhere.`
								: `${
										held?.registered
											? `${shortcutLabel(keys, mac)} ${mac ? 'opens the bar' : 'opens the bar and starts the microphone'} from anywhere.`
											: (held?.problem ?? `${shortcutLabel(keys, mac)} is not registered.`)
									} You can change it in Settings, under Keyboard.`}
						</span>
					</span>
				</div>
			)}
			{api.openChat && api.openControlBar && (
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Try it</span>
						<span className="first-run-detail" aria-live="polite">
							{opened
								? 'Press it again to hide the bar or to bring it back.'
								: 'The bar offers a few things to ask. Nothing is sent until you send it.'}
						</span>
						{problem && (
							<span className="first-run-problem" role="alert">
								{problem}
							</span>
						)}
					</span>
					<Button size="xs" variant="outline" onClick={() => void open()}>
						Open the bar
					</Button>
				</div>
			)}
		</>
	)
}

/**
 * The same first try in Settings, for someone who turns computer use on there: it shows once the
 * switch went from off to on while the page was up. `enabled` is undefined while that is not known.
 */
export function ComputerUseFirstTry({
	api,
	settings,
	enabled,
	target,
}: {
	api: Api | undefined
	settings?: DesktopSettings
	enabled: boolean | undefined
	target?: { projectId?: string; sessionId?: string }
}) {
	const wasOff = useRef(false)
	if (enabled === false) wasOff.current = true
	if (!api || !enabled || !wasOff.current) return null
	return (
		<section className="first-run-rows first-try" aria-label="Try computer use">
			<ComputerUseSteps api={api} settings={settings} target={target} />
		</section>
	)
}

/**
 * The extras band: two switches wired to the settings they always were. A switch writes when it
 * is pressed, so closing the window at any point keeps what the person chose.
 */
export function ExtrasBand({ api, productName }: { api: Api; productName: string }) {
	const desktop = useDesktopSettings(api, true)
	const config = useConfigSettings(api, Boolean(api.configSettings))
	const notifications = desktop.settings?.attentionSignals ?? true
	const computer = computerUseEnabled(config.view)
	const attention = attentionCopy(typeof navigator === 'undefined' ? '' : navigator.platform)
	return (
		<section className="first-run-band" aria-label="Extras">
			<h2 className="first-run-label">Extras</h2>
			<div className="first-run-rows">
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name" id="first-run-notifications">
							{attention.name}
						</span>
						<span className="first-run-detail" id="first-run-notifications-detail">
							{attention.does} Notification banners are set in Settings, under Notifications.
						</span>
					</span>
					<button
						type="button"
						role="switch"
						className="first-run-switch"
						aria-checked={notifications}
						aria-labelledby="first-run-notifications"
						aria-describedby="first-run-notifications-detail"
						data-on={notifications || undefined}
						disabled={!desktop.settings}
						onClick={() => void desktop.change({ attentionSignals: !notifications })}
					/>
				</div>
				{api.configSettings && (
					<div className="first-run-row">
						<span className="first-run-copy">
							<span className="first-run-name" id="first-run-computer-use">
								Computer use
							</span>
							<span className="first-run-detail">
								Let {productName} see your screen and use the mouse and keyboard in apps on this
								computer. In a conversation it asks before it uses an app. The control bar has Full
								access and acts there without asking, until you turn that off in Settings. Off until
								you turn it on.
							</span>
						</span>
						<button
							type="button"
							role="switch"
							className="first-run-switch"
							aria-checked={computer}
							aria-labelledby="first-run-computer-use"
							data-on={computer || undefined}
							disabled={!config.view}
							onClick={() => void config.change(COMPUTER_USE, !computer)}
						/>
					</div>
				)}
				{/* The switch shows the press at once; what it leads to waits for the saved setting. */}
				{computerUseEnabled(config.saved) && (
					<>
						<MacHelperCard api={api} placement="first-run" />
						<ComputerUseSteps api={api} settings={desktop.settings} takesShortcut />
					</>
				)}
				{(desktop.error || config.errors[COMPUTER_USE]) && (
					<p className="first-run-problem" role="alert">
						{desktop.error || config.errors[COMPUTER_USE]}
					</p>
				)}
			</div>
			{config.confirmation && (
				<SettingsConfirmDialog
					copy={confirmationCopy(config.confirmation.message)}
					onConfirm={config.confirm}
					onCancel={config.dismiss}
					returnFocus={() => document.getElementById('first-run-computer-use')}
				/>
			)}
		</section>
	)
}
