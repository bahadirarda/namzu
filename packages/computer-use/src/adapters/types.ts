import type {
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseResult,
	ComputerUseSettleRequest,
	ComputerUseSettleResult,
	DisplayGeometry,
	DisplayInfo,
	FocusWindowResult,
	Rect,
	ScreenArea,
	ScreenshotResult,
	UiActResult,
	UiElementAction,
	UiPickFileResult,
	UiSnapshot,
	UiSnapshotOptions,
	WindowBinding,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'

/**
 * Platform-specific execution surface behind `SubprocessComputerUseHost`.
 * Each adapter owns its CLI invocations, capability probe, and error mapping.
 *
 * `capabilities` is frozen at probe time and reflects what actually works on
 * the host, not what the action union permits. An adapter that keeps a
 * process between calls (the Windows cua-driver backend does) releases it in
 * `dispose`.
 *
 * Units follow the SDK's host contract: physical pixels, action points
 * relative to the display of the last capture.
 */
export interface Adapter {
	readonly capabilities: ComputerUseCapabilities
	/** What drives the desktop, for diagnosis: `cua-driver 0.73.1`, `powershell`. */
	readonly backend?: string
	/** Why the preferred backend is not the one in use, when the adapter fell back. */
	readonly fallbackReason?: string
	/**
	 * The adapter itself stops a call in flight when the call's signal aborts (it hears the signal
	 * and throws `CallAbortedError`). One that does not leaves the host to stop waiting for it: the
	 * work finishes on its own, and the answer says it may have been sent.
	 */
	readonly cancelsInFlight?: boolean
	getDisplayGeometry(): Promise<DisplayGeometry>
	/** With `capabilities.displays`. */
	listDisplays?(): Promise<readonly DisplayInfo[]>
	execute(action: ComputerUseAction): Promise<ComputerUseResult>
	/** With `capabilities.windows`. */
	listWindows?(): Promise<readonly WindowInfo[]>
	/** Windows that are not on screen: minimised, or on another desktop. */
	listAwayWindows?(): Promise<readonly WindowInfo[]>
	/**
	 * Every area a window takes up now, for leaving applications out of pictures. Without it the
	 * host takes {@link Adapter.listWindows}, leaving minimised windows aside.
	 */
	listScreenAreas?(): Promise<readonly ScreenArea[]>
	/** With `capabilities.windows`. */
	focusWindow?(id: string): Promise<FocusWindowResult>
	/** With `capabilities.windowCapture`. */
	captureWindow?(id: string): Promise<WindowScreenshotResult>
	/** Name a window for one live click without a picture. */
	bindWindow?(id: string): Promise<WindowBinding>
	/** Optional passive capture; the callback publishes its input token only when used. */
	sampleFocusedWindow?(window: WindowInfo): Promise<(() => WindowScreenshotResult) | undefined>
	isFocusedWindow?(window: WindowInfo): Promise<boolean>
	/** With `capabilities.windowCapture`. Forward any observed tree through `uiSnapshot`. */
	executeWindow?(
		captureId: string,
		action: WindowInputAction,
	): Promise<WindowInputResult | undefined>
	/**
	 * Waits for the window the last input went to to stop changing, as the
	 * window reports it: within `budgetMs`, or up to `maxMs` while it is still
	 * changing, loading or not answering. Undefined when it cannot say.
	 */
	settleAfterInput?(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined>
	/** With `capabilities.regionCapture`. */
	captureRegion?(rect: Rect, display?: string): Promise<ScreenshotResult>
	/** With `capabilities.uiTree`. */
	uiSnapshot?(windowId?: string, options?: UiSnapshotOptions): Promise<UiSnapshot>
	/** With `capabilities.uiTree`. */
	uiAct?(ref: string, action: UiElementAction, value?: string): Promise<UiActResult>
	/** Single native hit-tested press. Must never fall through to ordinary input. */
	invokeVisible?(ref: string): Promise<UiActResult>
	/** With `capabilities.filePanel`. */
	uiPickFile?(
		path: string,
		options?: {
			readonly windowId?: string
			/** Asked before each thing sent to the panel: why it must not be sent now, if it must not. */
			readonly held?: () => Promise<string | undefined>
		},
	): Promise<UiPickFileResult>
	dispose?(): Promise<void>
	/**
	 * Lets go of what the adapter keeps running while nobody uses it; the next call starts it again.
	 * Optional: an adapter that holds nothing between calls has nothing to let go of.
	 */
	release?(stillIdle?: () => boolean): Promise<void>
}

/**
 * Factory: probes the environment (env, PATH binaries, compositor type),
 * returns a ready adapter. The probe is intentionally synchronous-ish
 * (may await a few `which` calls) and throws `AdapterUnavailableError` if
 * the platform is fundamentally incompatible.
 */
export type AdapterFactory = () => Promise<Adapter>

export class AdapterUnavailableError extends Error {
	constructor(
		message: string,
		readonly missing: readonly string[] = [],
	) {
		super(message)
		this.name = 'AdapterUnavailableError'
	}
}

export class ActionCapabilityError extends Error {
	constructor(action: ComputerUseAction['type'], capability: string, detail?: string) {
		super(
			`computer-use: action "${action}" requires capability "${capability}"${detail ? ` (${detail})` : ''}`,
		)
		this.name = 'ActionCapabilityError'
	}
}
