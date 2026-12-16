import type { ControlBarVoiceApi } from './control-bar-voice.js'
import type { DesktopApi } from './protocol.js'

export interface ControlBarState {
	running: boolean
	result?: string
	error?: string
	approval?: { id: string; title: string; detail?: string; once: boolean }
}

export interface ControlBarApi
	extends ControlBarVoiceApi,
		Pick<DesktopApi, 'macHelperPermissions' | 'macHelperAction'> {
	state(): Promise<ControlBarState>
	onState(listener: (state: ControlBarState) => void): () => void
	send(text: string): Promise<void>
	close(): void
	stop(): void
	resize(height: number): void
	answer(id: string, choice: 'allow' | 'once' | 'deny'): Promise<void>
	settings(): void
}

declare global {
	interface Window {
		readonly controlBar: ControlBarApi
	}
}
