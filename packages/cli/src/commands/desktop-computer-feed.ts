/**
 * What the model saw after a `computer_use` call, told to the desktop so a person can see it too.
 * The picture is made small before it leaves the engine; the desktop keeps only the newest few.
 * One `namzu/` notification per call that returned a screenshot, beside the usage and outcome ones.
 */
export const COMPUTER_FRAME_NOTIFICATION = 'namzu/session/computer-frame'

export interface ComputerFrameNotification {
	readonly sessionId: string
	/** The tool call this belongs to, as the call row names it. */
	readonly toolUseId?: string
	readonly frameId: string
	/** What the model did that produced this picture, in the words of the call row. */
	readonly action: string
	/** The application the call worked on, when it could be told. */
	readonly app?: string
	readonly mimeType: 'image/png' | 'image/jpeg'
	/** The picture, base64. */
	readonly data: string
	readonly width: number
	readonly height: number
	/** Where a click landed, as fractions of the picture, when the call clicked. */
	readonly point?: { readonly x: number; readonly y: number }
}

/**
 * Named at `initialize` by an app that can show a JPEG computer frame. An engine that does not see
 * it sends PNG frames only, so an older app is never handed a picture it cannot draw.
 */
export const COMPUTER_FRAME_JPEG_CAPABILITY = 'namzu/computer-frame-jpeg'

export const COMPUTER_BACKEND_NOTIFICATION = 'namzu/session/computer-backend'
/**
 * One step the agent took on the screen, in words (never typed text, field values or pictures): the
 * fields of a step trail row beside `sessionId`. The app lists them under "What I did".
 */
export const COMPUTER_STEP_NOTIFICATION = 'namzu/session/computer-step'
export const COMPUTER_POINTER_NOTIFICATION = 'namzu/session/computer-pointer'
/** Negotiated request. A paint receipt cannot approve a call or supply new coordinates. */
export const COMPUTER_ICON_PREVIEW = 'namzu/session/preview-app-icon'
/** What the engine is waiting on between steps; the app shows it on the activity line. */
export const ACTIVITY_NOTIFICATION = 'namzu/session/activity'
