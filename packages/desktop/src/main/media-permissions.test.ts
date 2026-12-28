import { describe, expect, it, vi } from 'vitest'
import {
	type MediaPermissionPolicy,
	type PermissionSession,
	answerMediaRequest,
	decideMediaCheck,
	decideMediaRequest,
	installMediaPermissions,
} from './media-permissions.js'

const PAGE = 'file:///app/dist/renderer/index.html'
const own = { id: 'own window' }
const other = { id: 'some other web contents' }

function policy(more: Partial<MediaPermissionPolicy> = {}): MediaPermissionPolicy {
	return {
		isOwnWindow: (webContents) => webContents === own,
		page: () => PAGE,
		...more,
	}
}
const frame = { isMainFrame: true, requestingUrl: PAGE }

describe('the microphone request', () => {
	it('is granted for audio only, from an own window, with no agreement of the app’s own', () => {
		expect(decideMediaRequest(policy(), own, 'media', { ...frame, mediaTypes: ['audio'] })).toBe(
			true,
		)
	})
	it('is granted when the page URL carries a fragment or a differently spelled path', () => {
		for (const requestingUrl of [
			`${PAGE}#settings`,
			`${PAGE}?pane=2`,
			'file:///app/dist/renderer/../renderer/index.html',
		])
			expect(
				decideMediaRequest(policy(), own, 'media', {
					isMainFrame: true,
					requestingUrl,
					mediaTypes: ['audio'],
				}),
			).toBe(true)
	})
	it('is denied for a malformed or missing page URL', () => {
		for (const requestingUrl of ['not a url', '', undefined])
			expect(
				decideMediaRequest(policy(), own, 'media', {
					isMainFrame: true,
					requestingUrl,
					mediaTypes: ['audio'],
				}),
			).toBe(false)
	})
	it('is denied while nothing in the window may listen', () => {
		expect(
			decideMediaRequest(policy({ listening: () => false }), own, 'media', {
				...frame,
				mediaTypes: ['audio'],
			}),
		).toBe(false)
	})
	it.each([[['video']], [['audio', 'video']], [['video', 'audio']], [[]], [undefined]])(
		'is denied when the request is %j',
		(mediaTypes) => {
			expect(
				decideMediaRequest(policy(), own, 'media', {
					...frame,
					mediaTypes: mediaTypes as never,
				}),
			).toBe(false)
		},
	)
	it('is denied for web contents that are not one of the main windows', () => {
		expect(decideMediaRequest(policy(), other, 'media', { ...frame, mediaTypes: ['audio'] })).toBe(
			false,
		)
		expect(decideMediaRequest(policy(), null, 'media', { ...frame, mediaTypes: ['audio'] })).toBe(
			false,
		)
	})
	it('is denied from a subframe or a page other than the app’s own', () => {
		expect(
			decideMediaRequest(policy(), own, 'media', {
				isMainFrame: false,
				requestingUrl: PAGE,
				mediaTypes: ['audio'],
			}),
		).toBe(false)
		expect(
			decideMediaRequest(policy(), own, 'media', {
				isMainFrame: true,
				requestingUrl: 'https://example.com/',
				mediaTypes: ['audio'],
			}),
		).toBe(false)
	})
})

describe('the microphone check', () => {
	it('answers true only for audio and an own window', () => {
		expect(decideMediaCheck(policy(), own, 'media', { ...frame, mediaType: 'audio' })).toBe(true)
		expect(
			decideMediaCheck(policy({ listening: () => false }), own, 'media', {
				...frame,
				mediaType: 'audio',
			}),
		).toBe(false)
		expect(decideMediaCheck(policy(), other, 'media', { ...frame, mediaType: 'audio' })).toBe(false)
		expect(decideMediaCheck(policy(), null, 'media', { ...frame, mediaType: 'audio' })).toBe(false)
		expect(decideMediaCheck(policy(), own, 'media', { ...frame, mediaType: 'video' })).toBe(false)
		expect(decideMediaCheck(policy(), own, 'media', { ...frame, mediaType: 'unknown' })).toBe(false)
	})
})

describe('every other permission', () => {
	it.each([
		'notifications',
		'geolocation',
		'clipboard-read',
		'clipboard-sanitized-write',
		'fullscreen',
		'pointerLock',
		'openExternal',
		'display-capture',
		'midi',
		'unknown',
	])('%s is answered as before (granted) whatever the sender', (permission) => {
		const shut = policy({ listening: () => false, system: () => false })
		expect(decideMediaRequest(shut, other, permission, {})).toBe(true)
		expect(decideMediaRequest(shut, null, permission, {})).toBe(true)
		expect(decideMediaCheck(shut, other, permission, {})).toBe(true)
		const answer = vi.fn()
		answerMediaRequest(shut, other, permission, {}, answer)
		expect(answer).toHaveBeenCalledExactlyOnceWith(true)
	})
})

describe('the system’s word on the microphone', () => {
	const audio = { ...frame, mediaTypes: ['audio'] }
	const ask = async (system: MediaPermissionPolicy['system'], details = audio) => {
		const answer = vi.fn()
		answerMediaRequest(policy({ system }), own, 'media', details, answer)
		await Promise.resolve()
		await Promise.resolve()
		return answer
	}

	it('tells that the microphone is being given, and of nothing else', async () => {
		const granted = vi.fn()
		const answer = vi.fn()
		answerMediaRequest(policy({ granted }), own, 'media', audio, answer)
		expect(granted).toHaveBeenCalledOnce()
		answerMediaRequest(policy({ granted }), other, 'media', audio, answer)
		answerMediaRequest(policy({ granted }), own, 'geolocation', frame, answer)
		answerMediaRequest(policy({ granted, system: async () => false }), own, 'media', audio, answer)
		await Promise.resolve()
		await Promise.resolve()
		expect(granted).toHaveBeenCalledOnce()
		expect(answer.mock.calls).toEqual([[true], [false], [true], [false]])
	})

	it('grants at once where the system already said yes', () => {
		const answer = vi.fn()
		answerMediaRequest(policy({ system: () => true }), own, 'media', audio, answer)
		expect(answer).toHaveBeenCalledExactlyOnceWith(true)
	})

	it('waits for the person where the system asks, and takes their answer', async () => {
		expect(await ask(async () => true)).toHaveBeenCalledExactlyOnceWith(true)
		expect(await ask(async () => false)).toHaveBeenCalledExactlyOnceWith(false)
		expect(
			await ask(async () => {
				throw new Error('unavailable')
			}),
		).toHaveBeenCalledExactlyOnceWith(false)
	})

	it('gives no grant where the window shows another page once the person has answered', async () => {
		let shown = PAGE
		const contents = { getURL: () => shown }
		let say!: (granted: boolean) => void
		const system = () =>
			new Promise<boolean>((resolve) => {
				say = resolve
			})
		const answer = vi.fn()
		const answered = new Promise((resolve) => answer.mockImplementation(resolve))
		answerMediaRequest(
			policy({ system, isOwnWindow: (value) => value === contents }),
			contents,
			'media',
			{ ...frame, mediaTypes: ['audio'] },
			answer,
		)
		shown = 'file:///app/dist/renderer/recovery.html'
		say(true)
		await answered
		expect(answer).toHaveBeenCalledExactlyOnceWith(false)
	})

	it('is not asked for a request the app’s own limits refuse', async () => {
		const system = vi.fn(async () => true)
		const answer = await ask(system, { ...frame, mediaTypes: ['audio', 'video'] })
		expect(answer).toHaveBeenCalledExactlyOnceWith(false)
		expect(system).not.toHaveBeenCalled()
	})

	it('holds the limits again after the person answered', async () => {
		let listening = true
		let answerSystem!: (granted: boolean) => void
		const answer = vi.fn()
		const system = () =>
			new Promise<boolean>((resolve) => {
				answerSystem = resolve
			})
		answerMediaRequest(policy({ listening: () => listening, system }), own, 'media', audio, answer)
		listening = false
		answerSystem(true)
		await Promise.resolve()
		expect(answer).toHaveBeenCalledExactlyOnceWith(false)
	})
})

describe('installation', () => {
	it('registers both handlers, and the request handler answers through its callback', () => {
		const handlers: {
			request?: Parameters<PermissionSession['setPermissionRequestHandler']>[0]
			check?: Parameters<PermissionSession['setPermissionCheckHandler']>[0]
		} = {}
		const session: PermissionSession = {
			setPermissionRequestHandler: (handler) => {
				handlers.request = handler
			},
			setPermissionCheckHandler: (handler) => {
				handlers.check = handler
			},
		}
		installMediaPermissions(session, policy())
		const answer = vi.fn()
		handlers.request?.(own, 'media', answer, { ...frame, mediaTypes: ['audio'] })
		handlers.request?.(own, 'media', answer, { ...frame, mediaTypes: ['audio', 'video'] })
		handlers.request?.(other, 'notifications', answer, {})
		expect(answer.mock.calls.map(([granted]) => granted)).toEqual([true, false, true])
		expect(handlers.check?.(own, 'media', 'file:///', { ...frame, mediaType: 'audio' })).toBe(true)
		expect(handlers.check?.(own, 'media', 'file:///', { ...frame, mediaType: 'video' })).toBe(false)
		expect(handlers.check?.(own, 'geolocation', 'file:///', {})).toBe(true)
	})
})
