/**
 * Electron grants every permission a page asks for unless a handler says otherwise. These handlers
 * change the answer for the microphone only: Namzu's own windows may open it, audio only, from the
 * app's own page and main frame. Whether the app may use a microphone at all is the system's to say,
 * and it is asked at the first request where it has not been asked. Every other permission is
 * answered exactly as before (granted).
 */
export interface MediaPermissionPolicy {
	/** True only for the main window's own web contents. */
	isOwnWindow(webContents: unknown): boolean
	/** The one page the windows load. */
	page(): string
	/** Whether anything in the window may listen just now; absent is at any time. */
	listening?(): boolean
	/** What the system says of the app, asking the person where it has not. Absent is yes. */
	system?(): boolean | Promise<boolean>
	/** Told as a page is about to be given the microphone. */
	granted?(): void
}

interface RequestDetails {
	requestingUrl?: string
	isMainFrame?: boolean
	mediaTypes?: readonly string[]
}
interface CheckDetails {
	requestingUrl?: string
	isMainFrame?: boolean
	mediaType?: string
}

/**
 * Whether `requesting` is the app's own page. Both sides go through the URL parser, so a fragment,
 * a query or a different but equivalent spelling of the same file path still counts as the page.
 */
function isAppPage(requesting: string | undefined, page: string): boolean {
	if (!requesting) return false
	try {
		const left = new URL(requesting)
		const right = new URL(page)
		left.hash = left.search = ''
		right.hash = right.search = ''
		return left.href === right.href
	} catch {
		return false
	}
}

/** Only an audio-only request from a window's own main frame and the app's own page. */
export function mayUseMicrophone(
	policy: MediaPermissionPolicy,
	webContents: unknown,
	details: { requestingUrl?: string; isMainFrame?: boolean },
	audioOnly: boolean,
): boolean {
	return (
		audioOnly &&
		policy.listening?.() !== false &&
		webContents !== null &&
		webContents !== undefined &&
		policy.isOwnWindow(webContents) &&
		details.isMainFrame === true &&
		isAppPage(details.requestingUrl, policy.page())
	)
}

export function decideMediaRequest(
	policy: MediaPermissionPolicy,
	webContents: unknown,
	permission: string,
	details: RequestDetails,
): boolean {
	if (permission !== 'media') return true
	const types = details.mediaTypes
	const audioOnly =
		Array.isArray(types) && types.length > 0 && types.every((type) => type === 'audio')
	return mayUseMicrophone(policy, webContents, details, audioOnly)
}

export function decideMediaCheck(
	policy: MediaPermissionPolicy,
	webContents: unknown,
	permission: string,
	details: CheckDetails,
): boolean {
	if (permission !== 'media') return true
	return mayUseMicrophone(policy, webContents, details, details.mediaType === 'audio')
}

/**
 * Answers a page's request: the app's own limits, then the system's word on the microphone, then
 * the limits once more where the person was asked and the window may have moved on.
 */
export function answerMediaRequest(
	policy: MediaPermissionPolicy,
	webContents: unknown,
	permission: string,
	details: RequestDetails,
	reply: (granted: boolean) => void,
): void {
	const answer = (granted: boolean) => {
		if (granted && permission === 'media') policy.granted?.()
		reply(granted)
	}
	const allowed = decideMediaRequest(policy, webContents, permission, details)
	if (!allowed || permission !== 'media' || !policy.system) {
		answer(allowed)
		return
	}
	const system = policy.system()
	if (typeof system === 'boolean') {
		answer(system)
		return
	}
	const stillAllowed = () => {
		if (!decideMediaRequest(policy, webContents, permission, details)) return false
		// The details are those of the asking; the window may show another page by now.
		const shown = (webContents as { getURL?(): string }).getURL?.()
		return shown === undefined || isAppPage(shown, policy.page())
	}
	void system.then(
		(granted) => answer(granted && stillAllowed()),
		() => answer(false),
	)
}

/** The slice of Electron's `Session` used here. */
export interface PermissionSession {
	setPermissionRequestHandler(
		handler:
			| ((
					webContents: unknown,
					permission: string,
					callback: (granted: boolean) => void,
					details: RequestDetails,
			  ) => void)
			| null,
	): void
	setPermissionCheckHandler(
		handler:
			| ((
					webContents: unknown,
					permission: string,
					origin: string,
					details: CheckDetails,
			  ) => boolean)
			| null,
	): void
}

export function installMediaPermissions(
	session: PermissionSession,
	policy: MediaPermissionPolicy,
): void {
	session.setPermissionRequestHandler((webContents, permission, callback, details) =>
		answerMediaRequest(policy, webContents, permission, details, callback),
	)
	session.setPermissionCheckHandler((webContents, permission, _origin, details) =>
		decideMediaCheck(policy, webContents, permission, details),
	)
}
