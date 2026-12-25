import { NAMED_FAILURE_SENTENCES } from '../shared/named-failures.js'
import type { DraftSaveAnswer, DraftSettings } from '../shared/protocol.js'
import { ReconnectRetry } from '../shared/reconnect-retry.js'

export interface DraftSettingsSnapshot {
	readonly value?: DraftSettings
	readonly loading: boolean
	readonly error?: string
}

type OwnerState = {
	value?: DraftSettings
	known: boolean
	revision: number
	readEpoch: number
	reading?: Promise<void>
	/** `left`: its pane moved on, so nobody waits for its answer. */
	refreshing?: { promise: Promise<void>; left?: boolean }
	write?: Promise<void>
	unconfirmed?: DraftSettings
	error?: string
}

/** Keeps a failed read distinct from an empty, successfully read draft. */
export class DraftSettingsStore {
	private readonly owners = new Map<string, OwnerState>()
	/** A failed read is asked once more when the connection comes back, never on a timer. */
	private readonly retries = new ReconnectRetry()
	constructor(
		private readonly read: (owner: string) => Promise<DraftSettings>,
		private readonly write: (owner: string, value: DraftSettings) => Promise<DraftSaveAnswer>,
		private readonly changed: (owner: string, snapshot: DraftSettingsSnapshot) => void,
		private readonly failed: (owner: string, error: unknown) => void,
	) {}
	private state(owner: string): OwnerState {
		let state = this.owners.get(owner)
		if (!state) {
			state = { known: false, revision: 0, readEpoch: 0 }
			this.owners.set(owner, state)
		}
		return state
	}
	snapshot(owner: string): DraftSettingsSnapshot {
		const state = this.state(owner)
		return { value: state.value, loading: !state.known, error: state.error }
	}
	get(owner: string): DraftSettings {
		return this.state(owner).value ?? {}
	}
	private publish(owner: string): void {
		this.changed(owner, this.snapshot(owner))
	}
	/** The owner left the screen: what is being read for it is no longer wanted. */
	cancelRead(owner: string): void {
		const state = this.state(owner)
		if (state.refreshing) state.refreshing.left = true
		this.supersede(state)
	}
	/** A newer choice or read takes over from whatever is on its way. */
	private supersede(state: OwnerState): void {
		state.refreshing = undefined
		this.retireRead(state)
	}
	private retireRead(state: OwnerState): void {
		state.readEpoch++
		state.reading = undefined
	}
	load(owner: string): Promise<void> {
		const state = this.state(owner)
		if (state.known || state.unconfirmed) return Promise.resolve()
		if (state.reading) return state.reading
		const revision = state.revision
		const epoch = ++state.readEpoch
		state.error = undefined
		this.publish(owner)
		const current = () => state.readEpoch === epoch && state.revision === revision
		const pending = Promise.resolve()
			.then(() => this.read(owner))
			.then(
				(value) => {
					if (!current()) return
					state.value = value
					state.known = true
					state.error = undefined
					state.reading = undefined
					this.retries.succeeded(owner)
					this.publish(owner)
				},
				(error) => {
					if (!current()) return
					this.retries.failed(owner, () => void this.load(owner))
					state.error = NAMED_FAILURE_SENTENCES['settings-unavailable']
					state.reading = undefined
					this.publish(owner)
					this.failed(owner, error)
				},
			)
		state.reading = pending
		return pending
	}
	/** The connection came back: every read that failed once is asked once more. */
	reconnected(): void {
		this.retries.reconnected()
	}
	/**
	 * Reacquiring a pane reloads main's choices, preserving any unconfirmed local write. A reload
	 * overtaken by a save or a retry follows the newer one; one whose pane moved on ends without a
	 * word. It fails only when the choices could not be saved or read.
	 */
	reload(owner: string): Promise<void> {
		const state = this.state(owner)
		if (state.refreshing) return state.refreshing.promise
		const refresh: NonNullable<OwnerState['refreshing']> = { promise: Promise.resolve() }
		state.refreshing = refresh
		const overtaken = () => state.refreshing !== refresh
		const follow = () => (refresh.left ? Promise.resolve() : this.reload(owner))
		refresh.promise = Promise.resolve()
			.then(async () => {
				if (overtaken()) return follow()
				let write = state.write
				while (write) {
					try {
						await write
					} catch (error) {
						if (overtaken()) return follow()
						if (state.write === write) throw error
					}
					if (overtaken()) return follow()
					if (state.write === write) break
					write = state.write
				}
				if (state.unconfirmed)
					throw new Error(state.error ?? 'Message settings could not be saved. Try again.')
				// A first read already in flight started after the last save, so it is as fresh as a
				// new one; joining it keeps `loading` from going true a second time.
				if (!(state.reading && !state.known)) {
					this.retireRead(state)
					state.known = false
				}
				await this.load(owner)
				if (overtaken()) return follow()
				if (!state.known || state.error)
					throw new Error(state.error ?? 'Saved message settings could not be loaded. Try again.')
			})
			.finally(() => {
				if (state.refreshing === refresh) state.refreshing = undefined
			})
		return refresh.promise
	}
	save(owner: string, value: DraftSettings): Promise<void> {
		const state = this.state(owner)
		const snapshot = structuredClone(value)
		const revision = ++state.revision
		this.supersede(state)
		const before = state.value
		state.value = snapshot
		state.unconfirmed = snapshot
		state.error = undefined
		this.publish(owner)
		// Serialize each owner's writes so a slower earlier choice cannot replace a later one.
		const pending = (state.write ?? Promise.resolve())
			.catch(() => {})
			.then(() => this.write(owner, snapshot))
			.then(
				(result) => {
					if (state.revision !== revision) return
					state.known = true
					state.unconfirmed = undefined
					state.error = undefined
					const refusal = result ? result.permissionModeRefused : undefined
					if (refusal) {
						// The engine did not take the mode: the menu goes back to the one it holds.
						const { permissionMode: _refused, ...kept } = snapshot.options ?? {}
						const held = before?.options?.permissionMode
						state.value = {
							...snapshot,
							options: { ...kept, ...(held !== undefined ? { permissionMode: held } : {}) },
						}
					}
					this.publish(owner)
					if (refusal) this.failed(owner, new Error(refusal))
				},
				(error) => {
					if (state.revision === revision) {
						state.error = 'Message settings could not be saved. Try again.'
						this.publish(owner)
					}
					throw error
				},
			)
		state.write = pending
		return pending
	}
	/** Keep the pending route durable until the guarded model selection succeeds. */
	async applyModel(owner: string, apply: () => Promise<void>): Promise<void> {
		const before = this.get(owner)
		await apply()
		const current = this.get(owner)
		if (
			before.modelPending &&
			current.modelPending &&
			before.choice?.provider === current.choice?.provider &&
			before.choice?.model === current.choice?.model &&
			before.autoRouting === current.autoRouting
		) {
			const { modelPending: _applied, ...settings } = current
			await this.save(owner, settings)
		}
	}
	retry(owner: string): Promise<void> {
		const state = this.state(owner)
		// Retry a failed write with the user's actual choice, without replacing it
		// with older settings from main.
		if (state.unconfirmed) return this.save(owner, state.unconfirmed)
		this.supersede(state)
		return this.load(owner)
	}
}
