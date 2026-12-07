import { teammateNameProblem } from '@namzu/sdk'

/** What the Overview remembers of each thread it started; the live state comes from the team. */
export interface ThreadRecord {
	readonly name: string
	readonly title: string
	readonly projectId: string
	readonly startedAt: number
	result?: string
}

const MAX_RESULT_CHARS = 8_000

/**
 * The threads one Overview started, in the order it started them. A thread is a teammate, so its name
 * is a teammate's name: lower-case words from the title, made unique with a number.
 */
export class ThreadBook {
	private readonly records = new Map<string, ThreadRecord>()

	/** A name for a title: its words joined by hyphens, unique among this book's threads and valid for a teammate. */
	nameFor(title: string, taken: (name: string) => boolean = () => false): string {
		const words = title
			.replace(/\u0131/gu, 'i')
			.normalize('NFKD')

			.replace(/\p{M}+/gu, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/gu, '-')
			.replace(/^-+|-+$/gu, '')
			.slice(0, 40)
			.replace(/-+$/u, '')
		const base = words.length > 0 && teammateNameProblem(words) === undefined ? words : 'thread'
		let name = base
		for (
			let n = 2;
			this.records.has(name) || taken(name) || teammateNameProblem(name) !== undefined;
			n++
		)
			name = `${base}-${n}`
		return name
	}

	add(record: Omit<ThreadRecord, 'result'>): void {
		this.records.set(record.name, { ...record })
	}

	remove(name: string): void {
		this.records.delete(name)
	}

	get(name: string): ThreadRecord | undefined {
		return this.records.get(name)
	}

	has(name: string): boolean {
		return this.records.has(name)
	}

	all(): readonly ThreadRecord[] {
		return [...this.records.values()]
	}

	/** What a thread said when its piece of work ended, or why it failed. Kept short. */
	settle(
		name: string,
		outcome: { readonly state: 'completed' | 'failed' | 'cancelled'; readonly text?: string },
	): void {
		const record = this.records.get(name)
		if (!record) return
		const text = outcome.text?.trim()
		record.result =
			outcome.state === 'completed'
				? (text || 'It finished and said nothing more.').slice(0, MAX_RESULT_CHARS)
				: outcome.state === 'cancelled'
					? 'It was stopped before it finished.'
					: `It failed${text ? `: ${text}` : '.'}`.slice(0, MAX_RESULT_CHARS)
	}
}
