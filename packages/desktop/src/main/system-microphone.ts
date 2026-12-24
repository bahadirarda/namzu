/** The slice of Electron's `systemPreferences` used here. */
export interface MicrophoneAccess {
	getMediaAccessStatus(type: 'microphone'): string
	askForMediaAccess(type: 'microphone'): Promise<boolean>
}

/**
 * Whether the system lets the app use a microphone. Only macOS is asked: it puts its own question
 * where it has none answered yet, and answers a refusal at once.
 */
export function systemMicrophone(
	platform: string,
	access: MicrophoneAccess,
): boolean | Promise<boolean> {
	if (platform !== 'darwin' || access.getMediaAccessStatus('microphone') === 'granted') return true
	return access.askForMediaAccess('microphone')
}

/** The system's page where microphone access is given, where it has one. */
export function microphoneSettingsAddress(platform: string): string | undefined {
	if (platform === 'darwin')
		return 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
	if (platform === 'win32') return 'ms-settings:privacy-microphone'
	return undefined
}
