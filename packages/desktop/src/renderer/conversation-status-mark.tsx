import type { ConversationGlyph } from '../shared/conversation-status.js'
import { LoaderCircleIcon, QuestionCircleIcon, ShieldQuestionIcon } from './icons.js'

/** A conversation's one status mark, the same in its sidebar row and in search. */
export function ConversationStatusMark({ glyph }: { glyph: ConversationGlyph }) {
	switch (glyph.kind) {
		case 'permission':
			return (
				<ShieldQuestionIcon className="size-3.5 text-warning-foreground" aria-label={glyph.label} />
			)
		case 'question':
			return (
				<QuestionCircleIcon className="size-3.5 text-warning-foreground" aria-label={glyph.label} />
			)
		case 'running':
			return (
				<LoaderCircleIcon
					className="thread-running-indicator"
					role="img"
					aria-label={glyph.label}
					aria-hidden={false}
				/>
			)
		case 'error':
			return <span className="connection-dot error" role="img" aria-label={glyph.label} />
		case 'unread':
			return <span className="thread-unread-dot" role="img" aria-label={glyph.label} />
		default:
			return null
	}
}
