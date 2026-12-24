import { describe, expect, it, vi } from 'vitest'
import { microphoneSettingsAddress, systemMicrophone } from './system-microphone.js'

const access = (status: string, granted = true) => ({
	getMediaAccessStatus: vi.fn(() => status),
	askForMediaAccess: vi.fn(async () => granted),
})

describe('what the system says of the microphone', () => {
	it('is yes on a Mac that already gave it, without asking again', () => {
		const given = access('granted')
		expect(systemMicrophone('darwin', given)).toBe(true)
		expect(given.askForMediaAccess).not.toHaveBeenCalled()
	})

	it.each([
		['not-determined', true],
		['not-determined', false],
		['denied', false],
		['restricted', false],
	])('asks the system on a Mac where it is %s, and takes its answer', async (status, granted) => {
		const system = access(status, granted)
		await expect(systemMicrophone('darwin', system)).resolves.toBe(granted)
		expect(system.askForMediaAccess).toHaveBeenCalledExactlyOnceWith('microphone')
	})

	it('is left to the microphone itself elsewhere', () => {
		const system = access('denied')
		expect(systemMicrophone('win32', system)).toBe(true)
		expect(system.getMediaAccessStatus).not.toHaveBeenCalled()
	})

	it('is given on the system’s own page, where it has one', () => {
		expect(microphoneSettingsAddress('darwin')).toBe(
			'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
		)
		expect(microphoneSettingsAddress('win32')).toBe('ms-settings:privacy-microphone')
		expect(microphoneSettingsAddress('linux')).toBeUndefined()
	})
})
