import { useState } from 'react'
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

type Api = Pick<
	DesktopApi,
	| 'settings'
	| 'setSettings'
	| 'onEvent'
	| 'configSettings'
	| 'setConfigSetting'
	| 'macHelperPermissions'
	| 'macHelperAction'
	| 'setMicrophoneNaming'
	| 'openChat'
	| 'openControlBar'
	| 'osState'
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
function ComputerUseSteps({ api, settings }: { api: Api; settings?: DesktopSettings }) {
	const [microphone, setMicrophone] = useState<'asking' | 'allowed' | 'refused'>()
	const [problem, setProblem] = useState<string>()
	const [opened, setOpened] = useState(false)
	const os = useOsState(api)
	const platform = typeof navigator === 'undefined' ? '' : navigator.platform
	const mac = /Mac/.test(platform)
	// The key that opens the bar is the Mac's; elsewhere the one that starts talking to it.
	const keys = mac ? settings?.controlBarShortcut : settings?.controlVoiceShortcut
	// Whether the system really holds that key now. Undefined until it has answered.
	const held = os?.shortcuts?.[mac ? 'controlBar' : 'controlVoice']
	/** Opens a microphone only so that the system asks now: nothing is listened to. */
	const allow = async () => {
		setMicrophone('asking')
		try {
			await api.setMicrophoneNaming?.(true)
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
			for (const track of stream.getTracks()) track.stop()
			setMicrophone('allowed')
		} catch {
			setMicrophone('refused')
		} finally {
			await api.setMicrophoneNaming?.(false)
		}
	}
	// A conversation without a project is enough for the bar, so this works on a new computer.
	const open = async () => {
		setProblem(undefined)
		try {
			const chat = await api.openChat?.()
			if (!chat) return
			await api.openControlBar?.(chat.id)
			setOpened(true)
		} catch {
			setProblem('Could not open the bar. Try again.')
		}
	}
	return (
		<>
			{api.setMicrophoneNaming && (
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Microphone</span>
						<span className="first-run-detail" aria-live="polite">
							{microphone === 'allowed'
								? 'The microphone can be used.'
								: microphone === 'refused'
									? 'No microphone could be opened. Check microphone access in your system settings, or go on without voice and type.'
									: 'For talking to the bar. Without it you type instead.'}
						</span>
					</span>
					{microphone !== 'allowed' && (
						<Button
							size="xs"
							variant="outline"
							disabled={microphone === 'asking'}
							onClick={() => void allow()}
						>
							{microphone === 'refused' ? 'Try again' : 'Allow microphone'}
						</Button>
					)}
				</div>
			)}
			{keys && held && (
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name">Shortcut</span>
						<span className="first-run-detail" aria-live="polite">
							{held.registered
								? `${shortcutLabel(keys, mac)} ${mac ? 'opens the bar' : 'starts talking to the bar'} from anywhere.`
								: (held.problem ?? `${shortcutLabel(keys, mac)} is not registered.`)}{' '}
							You can change it in Settings.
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
				{computer && !config.confirmation && (
					<>
						<MacHelperCard api={api} placement="first-run" />
						<ComputerUseSteps api={api} settings={desktop.settings} />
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
