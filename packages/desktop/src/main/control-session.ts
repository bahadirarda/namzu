import { COMPUTER_USE_REQUEST } from '../shared/computer-protocol.js'
import type { ControlBarState } from '../shared/control-bar.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'

interface TaskHost {
	create(): Promise<{ id: string }>
	send(id: string, text: string): void | Promise<void>
	cancel(id: string): Promise<void>
	release(id: string): Promise<void>
	paint(state: ControlBarState): void
	approval(id: string): ControlBarState['approval']
	answer(id: string, request: string, choice: 'allow' | 'once' | 'deny'): void
}

/** One panel owns a single private session. Opening the panel does not start a model. */
export class ControlSession {
	private current: ControlBarState = { running: false }
	private epoch = 0
	private closed = false
	private session?: string

	constructor(private readonly host: TaskHost) {}

	get id() {
		return this.session
	}
	get state() {
		return this.current
	}

	private paint(next: ControlBarState) {
		if (this.closed) return
		this.current = next
		this.host.paint(next)
	}

	async send(input: unknown): Promise<void> {
		if (this.closed || this.state.running)
			throw new ExpectedHostAnswer('A computer task is already running.')
		if (typeof input !== 'string' || !input.trim() || input.length > 4000)
			throw new ExpectedHostAnswer('Enter a task of up to 4,000 characters.')
		const epoch = ++this.epoch
		this.paint({ running: true })
		try {
			if (!this.session) {
				const { id } = await this.host.create()
				if (epoch !== this.epoch) {
					await this.host.release(id)
					return
				}
				this.session = id
			}
			await this.host.send(this.session, COMPUTER_USE_REQUEST + input.trim())
		} catch (error) {
			if (epoch !== this.epoch) return
			const message =
				error instanceof ExpectedHostAnswer
					? error.message
					: 'Could not start the computer task. Check your project and model.'
			this.paint({ running: false, error: message })
			throw new ExpectedHostAnswer(message)
		}
	}

	observe(event: DesktopEvent) {
		const id = this.session
		if (!id || this.closed) return
		if (event.kind === 'permission') {
			if (event.request.sessionId !== id) return
			const approval = this.host.approval(id)
			if (!approval) {
				// A compact card cannot safely represent arbitrary commands or questions.
				this.stop('This task needs a different kind of approval. Try it in a conversation.')
				return
			}
			this.paint({ running: true, approval })
			return
		}
		if (!('sessionId' in event) || event.sessionId !== id) return
		if (event.kind === 'permission-cleared') {
			this.paint({ ...this.current, approval: this.host.approval(id) })
		} else if (event.kind === 'state') {
			this.paint({
				running: event.running,
				...(event.running
					? { approval: this.current.approval }
					: {
							result: this.current.result,
							error: event.error || this.current.error,
						}),
			})
		} else if (event.kind === 'update' && event.update.kind === 'turn_ended') {
			const { stopReason, result, error } = event.update
			this.paint({
				running: false,
				...(stopReason === 'end_turn'
					? { result: result?.trim() }
					: {
							error:
								this.current.error ??
								(stopReason === 'cancelled'
									? 'Task stopped.'
									: error || 'The task could not finish.'),
						}),
			})
		} else if (event.kind === 'conversation-removed') {
			this.session = undefined
			this.paint({ running: false, error: 'The computer session has ended.' })
		}
	}

	answer(id: unknown, choice: unknown) {
		const approval = this.current.approval
		if (
			!this.session ||
			!approval ||
			approval.id !== id ||
			(choice !== 'allow' && choice !== 'deny' && !(choice === 'once' && approval.once))
		)
			throw new ExpectedHostAnswer('This request is no longer available.')
		this.host.answer(this.session, approval.id, choice)
	}

	stop(reason = 'Task stopped.') {
		if (!this.current.running) return
		const epoch = ++this.epoch
		if (!this.session) {
			this.paint({ running: false, error: reason })
			return
		}
		this.paint({ running: true, error: reason })
		void this.host.cancel(this.session).catch(() => {
			if (epoch === this.epoch)
				this.paint({ running: true, error: 'Could not stop the task. Try again.' })
		})
	}

	close() {
		if (this.closed) return
		this.closed = true
		this.epoch++
		if (this.session) void this.host.release(this.session).catch(() => undefined)
	}
}
