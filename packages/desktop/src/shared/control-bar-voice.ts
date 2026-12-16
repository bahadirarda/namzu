/** The bar can dictate one request. It has no access to conversations or voice settings. */
export interface ControlBarVoiceApi {
	voiceStart(): Promise<void>
	voiceAudio(samples: Float32Array): Promise<void>
	voiceStop(): Promise<string>
	voiceCancel(): Promise<void>
	onVoiceFailed(listener: (message: string) => void): () => void
}

export const BAR_VOICE_MESSAGES = {
	consent: 'Set up voice input and allow microphone access in Settings → Desktop.',
	setup: 'Download voice input in Settings → Desktop to use the microphone.',
	focus: 'Focus the control bar before speaking.',
	busy: 'A voice request is already in progress.',
	ended: 'Voice input has stopped. Try again.',
	audio: 'The microphone audio was interrupted. Try again.',
	offline: 'Local listening stopped responding. Try again.',
	silence: 'No speech was recognized. Try speaking again.',
	limit: 'The spoken request was too long. Try a shorter one.',
} as const
