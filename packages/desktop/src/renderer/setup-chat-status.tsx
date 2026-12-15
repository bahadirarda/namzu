import type { SetupChatController, SetupChatState } from './setup-chat-controller.js'
import { Button } from './ui/button.js'

/**
 * What a "Set it up for me" job shows once it has started: one line (working, ready, or why it did
 * not finish) and the buttons for that moment. Shared by the offer card and the Settings section.
 */
export function SetupChatStatus({
	state,
	controller,
	onUseApi,
	plain,
}: {
	state: SetupChatState
	controller: SetupChatController
	/** "Use an API model instead". */
	onUseApi: () => void
	/** The card draws its own buttons; Settings uses the quiet ones. */
	plain?: boolean
}) {
	if (state.kind === 'idle') return null
	const button = (action: string, label: string, onClick: () => void, tone?: 'accept') =>
		plain ? (
			<button
				key={action}
				type="button"
				className="approval-button"
				data-action={action}
				{...(tone ? { 'data-tone': tone } : {})}
				onClick={onClick}
			>
				{label}
			</button>
		) : (
			<Button key={action} type="button" variant="outline" size="sm" onClick={onClick}>
				{label}
			</Button>
		)
	return (
		<>
			<output
				className={plain ? 'offer-text' : 'decision-result'}
				data-testid="setup-chat-line"
				data-state={state.kind}
				data-ok={state.kind === 'done' ? true : state.kind === 'failed' ? false : undefined}
				data-tone={state.kind === 'done' ? 'good' : state.kind === 'failed' ? 'bad' : undefined}
				aria-live="polite"
			>
				{state.kind === 'starting' ? 'Opening the conversation…' : null}
				{state.kind === 'working' ? state.text : null}
				{state.kind === 'done' || state.kind === 'failed' || state.kind === 'found'
					? state.text
					: null}
			</output>
			{state.kind === 'working' && (
				<div className={plain ? 'approval-actions offer-actions' : 'decision-actions'}>
					{button('open-setup', 'Open the conversation', controller.openConversation)}
					{button('check-setup', 'Check it', () => void controller.checkNow())}
					{button('cancel-setup', 'Cancel', controller.dismiss)}
				</div>
			)}
			{state.kind === 'found' && (
				<div className={plain ? 'approval-actions offer-actions' : 'decision-actions'}>
					{button('use-setup', 'Use it', () => void controller.useFound(), 'accept')}
					{button('open-setup', 'Open the conversation', controller.openConversation)}
					{button('close', 'Close', controller.dismiss)}
				</div>
			)}
			{state.kind === 'failed' && (
				<div className={plain ? 'approval-actions offer-actions' : 'decision-actions'}>
					{state.sessionId
						? button('open-setup', 'Open the conversation', controller.openConversation)
						: null}
					{button('retry-setup', 'Try again', () => void controller.tryAgain())}
					{button('use-api', 'Use an API model instead', () => {
						controller.dismiss()
						onUseApi()
					})}
				</div>
			)}
			{(state.kind === 'done' || state.kind === 'failed') && (
				<div className={plain ? 'approval-actions offer-actions' : 'decision-actions'}>
					{button('close', 'Close', controller.dismiss)}
				</div>
			)}
		</>
	)
}
