import type { DesktopApi } from '../shared/protocol.js'
import { confirmationCopy, defaultToggle, stateFor } from './config-settings-model.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { useConfigSettings } from './use-config-settings.js'
import { useDesktopSettings } from './use-desktop-settings.js'

type Api = Pick<
	DesktopApi,
	'settings' | 'setSettings' | 'onEvent' | 'configSettings' | 'setConfigSetting'
>

const COMPUTER_USE = 'computerUse.enabled'

/**
 * The extras band: two switches wired to the settings they always were. A switch writes when it
 * is pressed, so closing the window at any point keeps what the person chose.
 */
export function ExtrasBand({ api, productName }: { api: Api; productName: string }) {
	const desktop = useDesktopSettings(api, true)
	const config = useConfigSettings(api, Boolean(api.configSettings))
	const notifications = desktop.settings?.attentionSignals ?? true
	const descriptor = config.view?.descriptors.find((item) => item.path === COMPUTER_USE)
	const state = config.view ? stateFor(config.view, COMPUTER_USE) : undefined
	const computer = state?.set
		? state.value === true
		: descriptor
			? defaultToggle(descriptor, config.view)
			: false
	return (
		<section className="first-run-band" aria-label="Extras">
			<h2 className="first-run-label">Extras</h2>
			<div className="first-run-rows">
				<div className="first-run-row">
					<span className="first-run-copy">
						<span className="first-run-name" id="first-run-notifications">
							Notifications
						</span>
						<span className="first-run-detail">
							Show a count on the icon and flash the taskbar when a conversation needs you.
						</span>
					</span>
					<button
						type="button"
						role="switch"
						className="first-run-switch"
						aria-checked={notifications}
						aria-labelledby="first-run-notifications"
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
								computer. It still asks before it uses an app. Off until you turn it on.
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
