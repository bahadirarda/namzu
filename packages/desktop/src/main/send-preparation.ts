/**
 * The work between a message being taken and the engine being asked for a reply: opening the
 * conversation again, saving the files. The engine hears nothing of a Stop pressed then (it has no
 * reply to stop, and the next request would start a fresh one), so the Stop is held here and the
 * message is not handed over.
 */

import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'

export const STOPPED_UNSENT = 'Stopped before it was sent. Your draft is kept.'

/** Why nothing was handed to the engine: the person asked to stop first. */
export class StoppedBeforeSend extends ExpectedHostAnswer {
	constructor() {
		super(STOPPED_UNSENT)
	}
}

export class SendPreparation {
	private asked = false
	private abandon: (() => void) | undefined
	private readonly stopped: Promise<never>
	private settle: (handedOver: boolean) => void = () => {}
	/** True once the engine was asked, false when this was given up. */
	readonly handedOver: Promise<boolean>

	constructor() {
		this.stopped = new Promise<never>((_resolve, reject) => {
			this.abandon = () => reject(new StoppedBeforeSend())
		})
		// Nobody may be waiting at the moment of the Stop.
		this.stopped.catch(() => undefined)
		this.handedOver = new Promise<boolean>((resolve) => {
			this.settle = resolve
		})
	}

	get stopAsked(): boolean {
		return this.asked
	}

	stop(): void {
		this.asked = true
		this.abandon?.()
	}

	/** Waits for one step, or gives up on it the moment a Stop is asked. The step itself runs on. */
	step<T>(work: Promise<T>): Promise<T> {
		work.catch(() => undefined)
		return Promise.race([work, this.stopped])
	}

	/** Throws when a Stop was asked. Called right before anything that cannot be taken back. */
	check(): void {
		if (this.asked) throw new StoppedBeforeSend()
	}

	/** The request is on its way to the engine: from here only the engine can call the reply stopped. */
	sent(): void {
		this.settle(true)
	}

	/** Nothing was handed over. Harmless after `sent`. */
	close(): void {
		this.settle(false)
	}
}
