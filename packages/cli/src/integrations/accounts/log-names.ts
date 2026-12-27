/**
 * A person is told which account could not be used; a log is not. The sentences that name such an
 * account are made here, together with how each is written where a log keeps it. Every record the
 * CLI and the SDK write goes through one sink, so the name is taken out there, whichever code logged
 * the sentence or an error that carries it.
 */

import { type LogRecord, type LogSink, NOOP_SINK } from '@namzu/sdk'

const WITHHELD = '(name withheld)'

/** Each sentence said with a name, and the same sentence without it. */
const sentences = new Map<string, string>()

/** `sentence` said with the account's name; a log gets it without. */
export function namingAccount(label: string, sentence: (name: string) => string): string {
	const shown = sentence(label)
	sentences.set(shown, sentence(WITHHELD))
	return shown
}

function withoutNames(value: unknown): unknown {
	if (typeof value !== 'string') return value
	let text = value
	for (const [shown, logged] of sentences) text = text.replaceAll(shown, logged)
	return text
}

export function withoutAccountNames(sink: LogSink): LogSink {
	// Left as it is: a record sent to nowhere is counted as dropped by this very object.
	if (sink === NOOP_SINK) return sink
	return {
		emit(record: LogRecord) {
			if (sentences.size === 0) return sink.emit(record)
			sink.emit({
				...record,
				body: withoutNames(record.body) as string,
				attributes: Object.fromEntries(
					Object.entries(record.attributes).map(([key, value]) => [key, withoutNames(value)]),
				),
			})
		},
	}
}
