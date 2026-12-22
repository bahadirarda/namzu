import { Button } from './ui/button.js'

/**
 * The person's last message, back in the message box to be changed. Sending replaces that message
 * and its reply.
 */
export interface EditingMessage {
	/** The message being replaced, by its id in the transcript. */
	messageId: string
	/** What Edit put in the box: cancelling takes back only what is still unchanged. */
	text: string
	files: readonly string[]
}

/** Above the message box for as long as sending would replace the last message. */
export function EditingMessageBar({ ran, onCancel }: { ran: boolean; onCancel: () => void }) {
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-1.5 text-xs text-muted-foreground">
			<output className="min-w-0 flex-1">
				<span className="font-medium text-foreground">Editing your last message.</span> Sending
				replaces it and its reply.
				{ran ? ' What Namzu already did is not undone: changed files stay changed.' : null}
			</output>
			<Button type="button" variant="ghost" size="xs" onClick={onCancel}>
				Cancel edit
			</Button>
		</div>
	)
}
