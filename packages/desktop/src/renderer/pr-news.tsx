/**
 * A message the pull request watch wrote, drawn as one line that names the news. Pressing it opens
 * the words the model was given.
 */
import { ChevronRightIcon } from 'lucide-react'
import type { HTMLAttributes } from 'react'
import type { ChatMessage, MessageNotice } from '../shared/protocol.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'

const NEWS: Record<string, string> = {
	checks: 'Checks failed',
	conflicts: 'Merge conflict',
	comments: 'Review comments',
}

/**
 * Whether a message is drawn as that line: one the watch wrote. One that did not go is drawn as any
 * other, which says so and offers to send it again.
 */
export function isPrNews(message: ChatMessage): message is ChatMessage & { notice: MessageNotice } {
	return message.role === 'user' && !message.unsent && message.notice?.kind === 'pull-request'
}

export function prNewsLine(notice: MessageNotice): string {
	const named = notice.news.flatMap((news) => NEWS[news] ?? [])
	return named.length ? named.join(' · ') : 'News from the pull request'
}

export function PrNews({
	message,
	children,
	...props
}: { message: ChatMessage & { notice: MessageNotice } } & HTMLAttributes<HTMLDivElement>) {
	return (
		<Collapsible {...props} className="pr-news">
			<CollapsibleTrigger className="activity-trigger">
				<span>{prNewsLine(message.notice)}</span>
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			<CollapsiblePanel>
				<p className="pr-news-text">{message.text}</p>
				{children}
			</CollapsiblePanel>
		</Collapsible>
	)
}
