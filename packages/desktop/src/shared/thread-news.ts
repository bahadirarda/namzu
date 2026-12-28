/**
 * What the app writes in a chat when a thread ended, or wrote to it, and no reply was started to say
 * so: the person pressed Stop, or has not written since Namzu opened; and when background commands
 * of the conversation were cut off, which starts no reply. The engine keeps the words themselves and
 * gives them to the chat with the person's next message.
 */
export type ThreadNewsEvent = 'finished' | 'failed' | 'note' | 'cut'

export interface ThreadNews {
	title: string
	event: ThreadNewsEvent
	/** With `failed`: it only paused, and what it did is kept. */
	paused?: true
}

/** The newest lines kept for one conversation. */
export const MAX_THREAD_NEWS = 20

/** One notice that reads; anything else is undefined. */
export function readThreadNews(value: unknown): ThreadNews | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const { title, event, paused } = value as Record<string, unknown>
	if (event !== 'finished' && event !== 'failed' && event !== 'note' && event !== 'cut')
		return undefined
	if (typeof title !== 'string') return undefined
	// biome-ignore lint/suspicious/noControlCharactersInRegex: a title is one line of plain words.
	const line = title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
	return {
		title: line.slice(0, 200),
		event,
		...(event === 'failed' && paused === true ? { paused: true as const } : {}),
	}
}

/** `noun` is what the chat calls its helpers: "Thread" in a project chat, "Agent" elsewhere. */
export function threadNewsLine(news: ThreadNews, noun: 'Thread' | 'Agent'): string {
	// The title of cut-off commands is their names, each in quotes already.
	if (news.event === 'cut') return `${news.title} didn’t finish before the last session ended.`
	const name = news.title ? `${noun} “${news.title}”` : `A ${noun.toLowerCase()}`
	if (news.event === 'finished') return `${name} finished.`
	if (news.event === 'failed') return `${name} ${news.paused ? 'paused' : 'failed'}.`
	return `${name} sent a message.`
}

export const THREAD_NEWS_HINT = 'Namzu reads this with your next message.'
