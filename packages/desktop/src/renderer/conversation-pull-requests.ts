import { useSyncExternalStore } from 'react'
import type { DesktopEvent } from '../shared/protocol.js'
import type { PullRequestMark, PullRequestMarks } from '../shared/pull-request-marks.js'

export interface PullRequestMarksApi {
	pullRequestMarks?(): Promise<PullRequestMarks>
	onEvent(listener: (event: DesktopEvent) => void): () => void
}

const NONE: PullRequestMarks = {}

/** This window's copy of how linked pull requests stand; main owns it and sends it whole. */
export class PullRequestMarksStore {
	private marks: PullRequestMarks = NONE
	private readonly listeners = new Set<() => void>()
	private stop: (() => void) | undefined
	private started = 0

	constructor(private readonly api: PullRequestMarksApi) {}

	snapshot = (): PullRequestMarks => this.marks

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		if (!this.stop) this.start()
		return () => {
			this.listeners.delete(listener)
			if (this.listeners.size > 0) return
			this.stop?.()
			this.stop = undefined
			this.marks = NONE
		}
	}

	private start(): void {
		const start = ++this.started
		let told = false
		this.stop = this.api.onEvent((event) => {
			if (event.kind !== 'pull-requests') return
			told = true
			this.accept(event.marks)
		})
		void this.api
			.pullRequestMarks?.()
			.then((marks) => {
				// A change told while this was on its way is the newer picture.
				if (start === this.started && this.stop && !told) this.accept(marks)
			})
			.catch(() => undefined)
	}

	private accept(marks: PullRequestMarks): void {
		this.marks = marks
		for (const listener of [...this.listeners]) listener()
	}
}

const stores = new WeakMap<object, PullRequestMarksStore>()
const noSubscribe = () => () => undefined

function storeOf(api: PullRequestMarksApi): PullRequestMarksStore {
	let store = stores.get(api)
	if (!store) {
		store = new PullRequestMarksStore(api)
		stores.set(api, store)
	}
	return store
}

/** The linked pull request of one conversation's row; nothing where there is no host. */
export function usePullRequestMark(conversationId: string): PullRequestMark | undefined {
	const api =
		typeof window === 'undefined' ? undefined : (window as { namzu?: PullRequestMarksApi }).namzu
	const store = api?.pullRequestMarks ? storeOf(api) : undefined
	return useSyncExternalStore(
		store?.subscribe ?? noSubscribe,
		() => store?.snapshot()[conversationId],
		() => undefined,
	)
}
