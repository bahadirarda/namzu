/** Runtime-owned entries. The renderer never supplies paths, model bytes, or download URLs. */
export interface LocalLibraryModel {
	id: string
	name: string
	repository: string
	description: string
	languages: readonly string[]
	language: string
	selected: boolean
	installation: 'ready' | 'missing' | 'failed' | 'installing'
	downloadBytes: number
	diskBytes: number | null
	progress?: {
		step: 'preparing' | 'downloading' | 'checking'
		downloadedBytes?: number
		totalBytes?: number
	}
	error?: string
	license?: string
	recommended?: boolean
}

export type VoiceLibrary = 'stt' | 'tts'

export type VoiceModelAction =
	| { kind: 'install' | 'remove'; id: string }
	| { kind: 'select'; id: string; language: string }
	| { kind: 'cancel' }

export interface ModelLibraryBridge {
	voiceModels(group: VoiceLibrary): Promise<LocalLibraryModel[]>
	voiceModelAction(group: VoiceLibrary, action: VoiceModelAction): Promise<void>
}
