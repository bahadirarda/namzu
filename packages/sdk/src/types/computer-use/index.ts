// ---------------------------------------------------------------------------
// Display server — the host environment's graphical stack
// ---------------------------------------------------------------------------

export type DisplayServer = 'darwin' | 'win32' | 'x11' | 'wayland' | 'unknown'

export function assertDisplayServer(value: DisplayServer): void {
	switch (value) {
		case 'darwin':
		case 'win32':
		case 'x11':
		case 'wayland':
		case 'unknown':
			return
		default: {
			const _exhaustive: never = value
			throw new Error(`Unknown DisplayServer: ${_exhaustive}`)
		}
	}
}

// ---------------------------------------------------------------------------
// Capabilities — frozen at host construction; model sees these via tool description
// ---------------------------------------------------------------------------

export interface ComputerUseCapabilities {
	readonly displayServer: DisplayServer
	readonly screenshot: boolean
	readonly mouse: boolean
	readonly keyboard: boolean
	readonly cursorPosition: boolean
	readonly clipboard: boolean
	/** Display action subset when known. Window capture and input are a separate path. */
	readonly supportedActions?: readonly ComputerUseAction['type'][]
	/** Supported click buttons; absent leaves button admission to the host. */
	readonly mouseClickButtons?: readonly MouseButton[]
	/** Supported drag buttons; absent leaves button admission to the host. */
	readonly mouseDragButtons?: readonly MouseButton[]
	/**
	 * The most clicks in a row one `mouse_click` may make (2 is a double-click).
	 * Absent means 1: the tool refuses a larger `count` before the host is
	 * reached, and does not offer the field to the model.
	 */
	readonly maxClickCount?: 1 | 2 | 3
	/**
	 * Why every flag above is false, when a host loaded but the desktop did
	 * not answer — a WSL process with PowerShell and no interactive Windows
	 * session, an ssh session with no display. Present, the tool stays
	 * mounted and says this in its description and in every refusal, so the
	 * model reads the reason once and does not try again.
	 */
	readonly unavailableReason?: string
	/**
	 * The host implements {@link ComputerUseHost.listWindows} and
	 * {@link ComputerUseHost.focusWindow}. Absent or false, the tool does not
	 * offer `list_windows` or `focus_window`, even when the methods exist.
	 */
	readonly windows?: boolean
	/**
	 * {@link ComputerUseHost.listWindows} says which window is in front, though windows cannot be
	 * switched: what is typed is checked against it, and nothing is typed where it cannot be said.
	 */
	readonly frontWindow?: boolean
	/**
	 * The host can capture and act on one named window without sharing the
	 * whole desktop. Requires `captureWindow` and `executeWindow`.
	 */
	readonly windowCapture?: boolean
	/**
	 * The host can tell its displays apart: it implements
	 * {@link ComputerUseHost.listDisplays} and honours `display` on actions and
	 * on {@link ComputerUseHost.captureRegion}. Absent or false, the tool does
	 * not offer a choice of display.
	 */
	readonly displays?: boolean
	/**
	 * Whether scoped pixel scrolling can be delivered safely. Explicit false
	 * refuses it before a batch starts; absent retains host-defined behavior.
	 */
	readonly windowScroll?: boolean
	/** Additional single-key commands the window input backend can deliver by name. */
	readonly windowNamedKeys?: readonly string[]
	/** Shortcuts deliverable as one modified keystroke to a window. No persistent holds. */
	readonly windowKeyChords?: readonly string[]
	/**
	 * The host implements {@link ComputerUseHost.captureRegion}. Absent or
	 * false, `zoom` still works: the tool crops a full capture instead, which
	 * costs one whole-display capture per zoom.
	 */
	readonly regionCapture?: boolean
	/**
	 * The host implements {@link ComputerUseHost.uiSnapshot} and
	 * {@link ComputerUseHost.uiAct}: an accessibility tree (Windows UI
	 * Automation, macOS AX, AT-SPI, or a driver that wraps one) whose
	 * elements can be acted on by reference instead of by pixel.
	 *
	 * @experimental The UI-tree surface is reserved for the host packages that
	 * implement it; its shape may still change in a minor release.
	 */
	readonly uiTree?: boolean
	/**
	 * The host can choose a file by its path in an open or save panel
	 * ({@link ComputerUseHost.uiPickFile}).
	 */
	readonly filePanel?: boolean
	/**
	 * The host can list windows that are not on screen and bring one back
	 * ({@link ComputerUseHost.listAwayWindows}).
	 */
	readonly awayWindows?: boolean
	/**
	 * The host can read the text in a window picture with an engine on this
	 * machine and number it ({@link WindowScreenshotResult.marks}), for windows
	 * that have no accessibility tree. Absent or false, the tool does not offer
	 * `marks` on a window screenshot.
	 */
	readonly ocrMarks?: boolean
}

// ---------------------------------------------------------------------------
// Geometry + screenshot payload
//
// Display actions use PHYSICAL pixels, not logical points or DPI-scaled
// units. A 3440x1440 monitor at 150 % scaling is 3440x1440 here. A point a
// host is asked to act on is relative to the top-left of one display: the one
// the action names, else the one the host last captured (the primary display
// for a host that cannot tell displays apart); the host adds that display's
// origin itself. A desktop whose displays have different pixel densities and
// one coordinate space in points (macOS) uses the primary display's pixels for
// every display's place and size. Window actions are the explicit
// exception: their coordinates are pixels of captureWindow's returned PNG,
// which the window driver may have downscaled.
// Window and UI-element bounds are the exception and say so: they are in
// virtual-desktop physical pixels, because a window can span displays.
// ---------------------------------------------------------------------------

export interface DisplayGeometry {
	readonly width: number
	readonly height: number
	readonly scaleFactor: number
}

/**
 * The display a capture shows.
 *
 * `x`/`y` place it in the virtual desktop (a monitor left of the primary has
 * a negative `x`); `width`/`height` are its physical size. `scaleFactor` is
 * physical pixels per logical pixel — 1 at 96 DPI on Windows, 1.5 at 150 %,
 * 2 on a Retina panel — reported for the host UI and for diagnosis; the tool
 * never multiplies by it, because every coordinate crossing this interface
 * is already physical.
 */
export interface DisplayInfo {
	/** Stable for the host's lifetime; what a host would accept to select this display. */
	readonly id: string
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly scaleFactor: number
	/** True for the display the operating system calls primary. */
	readonly primary?: boolean
	/** What the system calls this display, such as a monitor's model name. */
	readonly name?: string
}

export interface ScreenshotResult {
	readonly data: Buffer
	readonly mimeType: 'image/png'
	/** Physical pixel width of `data`. */
	readonly width: number
	/** Physical pixel height of `data`. */
	readonly height: number
	/**
	 * The display this capture shows. A host should always set it; one written
	 * before it existed does not, and the tool then assumes a single display at
	 * the origin whose size is the capture's own, with a scale factor of 1.
	 */
	readonly display?: DisplayInfo
}

/** A rectangle in physical pixels. What its origin is relative to depends on where it appears. */
export interface Rect {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/** A part of the screen that one application's window takes up now. */
export interface ScreenArea {
	/** Application or process name, as {@link WindowInfo.app}. */
	readonly app: string
	/** As {@link WindowInfo.bundleName}: a rule about an application may name either. */
	readonly bundleName?: string
	/** Virtual-desktop physical pixels, as {@link WindowInfo.bounds}. */
	readonly bounds: Rect
}

/** One top-level window, as {@link ComputerUseHost.listWindows} reports it. */
export interface WindowInfo {
	/** Opaque and host-defined (an HWND in hex, a CGWindowID, an X11 window id); valid for {@link ComputerUseHost.focusWindow}. */
	readonly id: string
	readonly title: string
	/** Application or process name, e.g. `msedge`, `Teams`, `Code`. */
	readonly app: string
	/**
	 * The application's file name, where a system shows a translated name in {@link app}. What
	 * computer use does in a window is decided by either.
	 */
	readonly bundleName?: string
	readonly pid: number
	/** Virtual-desktop physical pixels — not display-relative. */
	readonly bounds: Rect
	readonly focused: boolean
	readonly minimized: boolean
	/** The window is on another desktop; see {@link ComputerUseHost.listAwayWindows}. */
	readonly otherDesktop?: boolean
	/**
	 * Whether the window has controls to act on by ref: `usable`, `few` (a handful, such as a canvas
	 * with a toolbar) or `none` (pixels only). Left out when the host has not read the window.
	 */
	readonly controls?: 'usable' | 'few' | 'none'
	/**
	 * How input reaches the window: `background` (without taking the person's pointer or focus),
	 * `needs-foreground` (the window takes input only when it is in front) or `read-only` (looked at,
	 * never acted on). Left out when the host does not know.
	 */
	readonly delivery?: 'background' | 'needs-foreground' | 'read-only'
}

/**
 * A run of text read from a window picture and numbered on it. The box is in
 * pixels of the PNG the host returned; a click at its centre points at the text.
 */
export interface WindowMark {
	/** 1, 2, 3, ... in reading order. */
	readonly n: number
	readonly text: string
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/** What a window capture may be asked for beyond the picture. */
export interface WindowCaptureOptions {
	/** Number the text in the picture ({@link WindowScreenshotResult.marks}). */
	readonly marks?: boolean
	/** `false`: a record of screen control the host keeps gets the look but no picture. */
	readonly record?: false
}

/** A PNG of one window. Its pixels are window-local, not display-relative. */
export interface WindowScreenshotResult {
	/** Physical pixels per desktop point in window.bounds. Omit if unknown. */
	readonly desktopScale?: number
	/** Monotonic host uptime in milliseconds just after capture. Compare only within one boot. */
	readonly capturedAtMs?: number
	/** Modifiers held at capture. An empty list means none were held. Omit when unknown. */
	readonly modifiers?: readonly ('shift' | 'command' | 'option' | 'control' | 'fn')[]
	readonly data: Buffer
	readonly mimeType: 'image/png'
	/** Pixel size of the exact PNG returned by the host. */
	readonly width: number
	readonly height: number
	readonly window: WindowInfo
	/**
	 * Opaque capture token. The host rejects actions after another window
	 * capture, driver restart, session revival, or target geometry change.
	 */
	readonly captureId: string
	/** A limitation of this capture, when the driver reports one. */
	readonly captureCoverage?: string
	/**
	 * With {@link WindowCaptureOptions.marks}: the text read from this picture,
	 * numbered. When the host could draw them, `data` already shows each box
	 * and number; `marksDrawn` says which.
	 */
	readonly marks?: readonly WindowMark[]
	readonly marksDrawn?: boolean
	/** How many more runs of text the picture had than `marks` lists. */
	readonly marksOmitted?: number
	/** Why `marks` was asked for and not given (no engine, the engine failed). */
	readonly marksNote?: string
}

/**
 * One window named for a single click at a point the host already knows. It has no picture.
 * Coordinates are pixels of `window.bounds`.
 *
 * @experimental
 */
export type WindowBinding = Pick<
	WindowScreenshotResult,
	'desktopScale' | 'width' | 'height' | 'window' | 'captureId'
>

/** How input is delivered to a captured window. Foreground may briefly activate it. */
export type WindowDeliveryMode = 'background' | 'foreground'

/** Window-local actions. A window-scoped mouse move is not a real OS move. */
export type WindowInputAction =
	| Extract<ComputerUseAction, { readonly type: 'mouse_click' | 'mouse_drag' | 'scroll' }>
	/** Foreground delivery sends text to the verified target window. */
	| {
			readonly type: 'type_text'
			readonly text: string
			readonly delivery_mode?: WindowDeliveryMode
	  }
	/**
	 * `foreground` explicitly permits the host to bring the verified target
	 * window forward for keys its background input path cannot deliver.
	 */
	| {
			readonly type: 'key'
			readonly keys: string
			readonly delivery_mode?: WindowDeliveryMode
	  }

/**
 * What {@link ComputerUseHost.focusWindow} achieved. Bringing a window to
 * the front is a request the operating system can refuse (Windows'
 * foreground lock is the common case), so a host reports the window that is
 * actually in front afterwards rather than assuming its request held.
 */
export interface FocusWindowResult {
	/** True only when `focusedId` is the requested window. */
	readonly ok: boolean
	/** The window in front after the attempt, or null when none could be read. */
	readonly focusedId: string | null
	/**
	 * Set with `detail` when the host did not try at all (the screen was in
	 * use, a prompt had it, the user said no). `not_delivered` / `safe` means
	 * nothing was done and asking again later is fine.
	 */
	readonly delivery?: ActionDelivery
	readonly retrySafety?: ActionRetrySafety
	/** Why, in words the model can act on. */
	readonly detail?: string
}

/**
 * An action an accessibility element can take by reference.
 *
 * @experimental See {@link ComputerUseCapabilities.uiTree}.
 */
export type UiElementAction =
	| 'invoke'
	| 'focus'
	| 'set_value'
	| 'toggle'
	| 'select'
	| 'expand'
	| 'collapse'
	| 'scroll_into_view'

/**
 * One accessibility element.
 *
 * @experimental See {@link ComputerUseCapabilities.uiTree}.
 */
export interface UiElement {
	/**
	 * Opaque reference for {@link ComputerUseHost.uiAct}. It names the control,
	 * not one reading of it: a host that can find the control again keeps the
	 * ref usable across snapshots, and fails with a {@link UiActFailureCode}
	 * when it cannot. Empty for an element the host cannot act on (a label, a
	 * group), which is in the tree for what it says. A host may also give a
	 * ref to a region it left unexpanded (see {@link UiElement.hiddenChildren});
	 * that ref is the `root` of a drill-down snapshot, not a target for `uiAct`.
	 */
	readonly ref: string
	/** Platform role, e.g. `Button`, `Edit`, `ListItem` (UIA ControlType) or `AXButton`. */
	readonly role: string
	readonly name: string
	/**
	 * The application gave this control no name: {@link name} is the text that stands beside it. It
	 * says which control is meant, and nothing is allowed, asked or refused on its words.
	 */
	readonly nameInferred?: true
	readonly value?: string
	/** A platform automation id, when the element has one. */
	readonly automationId?: string
	/** Virtual-desktop physical pixels, when the element is on screen. */
	readonly bounds?: Rect
	/** Element states such as `focused`, `disabled`, `selected`, `checked`, `expanded`. */
	readonly states?: readonly string[]
	readonly actions?: readonly UiElementAction[]
	readonly children?: readonly UiElement[]
	/**
	 * How many children of this element the host left out of the snapshot to
	 * keep it short. Read them with a snapshot whose {@link UiSnapshotOptions.root}
	 * is this element's ref.
	 */
	readonly hiddenChildren?: number
}

/**
 * An accessibility tree for one window.
 *
 * @experimental See {@link ComputerUseCapabilities.uiTree}.
 */
export interface UiSnapshot {
	readonly windowId?: string
	/** The window's title, as its application sets it. */
	readonly title?: string
	/** The owning application or process name, as in {@link WindowInfo.app}. */
	readonly app?: string
	/** macOS: the application's file name, where {@link app} is a translation of it. */
	readonly bundleName?: string
	readonly root: UiElement
	/** True when the host stopped walking the tree before it ended (a size or time bound). */
	readonly truncated?: boolean
	/**
	 * True when the tree is an outline of a larger one: regions carry
	 * {@link UiElement.hiddenChildren} and can be opened with
	 * {@link UiSnapshotOptions.root}.
	 */
	readonly outline?: boolean
	/** How many controls the whole window holds, when the host knows. */
	readonly total?: number
	/** True when this snapshot is one region of the window (it was asked for with `root`). */
	readonly region?: boolean
	/** For a region listed in pages: the `offset` that reads the page after this one. */
	readonly next?: number
	/** The text selected in the window, when the host could read it. */
	readonly selectedText?: string
}

/**
 * What a snapshot is asked to read.
 *
 * @experimental See {@link ComputerUseCapabilities.uiTree}.
 */
export interface UiSnapshotOptions {
	/**
	 * Return the cached window-input observation with this sequence, or reject if
	 * it is no longer current. Only used with a sequence supplied by this host
	 * and a matching explicit window id, without a text query.
	 */
	readonly observedTreeSequence?: number
	/** A ref from an earlier snapshot: read only that element's subtree. Refs outside it stay valid. */
	readonly root?: string
	/** With `root`: skip this many of the region's children (the page a snapshot reported as `next`). */
	readonly offset?: number
	/** Only controls whose text contains this (case-insensitive), with the elements above them. */
	readonly query?: string
	/**
	 * Only controls of this role (case-insensitive; several may be joined with
	 * a comma), with the elements above them. Combines with `query`.
	 */
	readonly role?: string
	/**
	 * Say of a switch or check box that is off that it is `unchecked`. A host that
	 * cannot tell says neither `checked` nor `unchecked`.
	 */
	readonly offStates?: boolean
}

/** Why a ref could not be acted on, as a typed failure. */
export type UiActFailureCode =
	/** The control the ref named is gone, or no longer something that can be acted on. */
	| 'STALE_REF'
	/** Several controls fit what the ref named; the host did not guess. */
	| 'AMBIGUOUS_TARGET'

/**
 * What {@link ComputerUseHost.uiAct} did.
 *
 * @experimental See {@link ComputerUseCapabilities.uiTree}.
 */
export interface UiActResult {
	readonly ok: boolean
	/** Why it did not, in words the model can act on (a stale ref, a disabled element). */
	readonly detail?: string
	/** Set when the ref could not be resolved to one control; nothing was sent. */
	readonly code?: UiActFailureCode
	/** What is known about the effect. Absent from a host that does not classify. */
	readonly delivery?: ActionDelivery
	/** Whether repeating the action blindly is safe. Set together with `delivery`. */
	readonly retrySafety?: ActionRetrySafety
	/** The state read back after a stateful action, when the host could read it. */
	readonly readBack?: {
		readonly expected?: string
		readonly observed?: string
	}
}

/**
 * What {@link ComputerUseHost.uiPickFile} did.
 *
 * @experimental See {@link ComputerUseCapabilities.filePanel}.
 */
export interface UiPickFileResult extends UiActResult {
	/** Set when the window shows no open or save panel; nothing was sent. */
	readonly noPanel?: boolean
}

/**
 * How far an action is known to have taken effect.
 *
 * - `delivered_verified`: the host read the state back and it matches.
 * - `delivered_unverified`: the input was sent (or may have been) and no
 *   read-back confirmed it. A failed or impossible read-back lands here, never
 *   in `not_delivered`.
 * - `not_delivered`: the action was refused before any input, or a read-back
 *   proved the state did not change.
 */
export type ActionDelivery = 'delivered_verified' | 'delivered_unverified' | 'not_delivered'

/**
 * `safe`: nothing reached the target, so the same action may be repeated.
 * `unsafe`: the action may have taken effect; inspect before repeating it.
 */
export type ActionRetrySafety = 'safe' | 'unsafe'

/**
 * What a window-scoped input action learned about its own delivery.
 *
 * @experimental See {@link ComputerUseHost.executeWindow}.
 */
export interface WindowInputResult {
	/** A reusable tree read after this input, available through uiSnapshot. */
	readonly observedTree?: {
		readonly sequence: number
		readonly windowId: string
	}
	readonly delivery: ActionDelivery
	readonly retrySafety: ActionRetrySafety
	readonly detail?: string
	/**
	 * Only part of the input went out, as typing that was stopped partway, or a press went out that
	 * may or may not have been taken. The rest of the batch does not run: it was planned on the whole
	 * of it having gone out.
	 */
	readonly interrupted?: true
	/** What the window read afterwards, when the host verified the input by reading it. */
	readonly readBack?: {
		readonly expected?: string
		readonly observed?: string
	}
}

export interface Point {
	readonly x: number
	readonly y: number
}

export type MouseButton = 'left' | 'right' | 'middle'

export type ScrollDirection = 'up' | 'down' | 'left' | 'right'

// ---------------------------------------------------------------------------
// Action — discriminated union over what a pointer-and-keyboard host can do
// ---------------------------------------------------------------------------

export type ComputerUseAction =
	| {
			readonly type: 'screenshot'
			/**
			 * `false`: the screen shows an application the person put off limits, so a host that keeps
			 * a record of what it did keeps no picture of this capture.
			 */
			readonly record?: false
			/**
			 * {@link DisplayInfo.id} of the display to capture; absent means the primary one. Sent
			 * only to a host with {@link ComputerUseCapabilities.displays}.
			 */
			readonly display?: string
	  }
	| {
			readonly type: 'cursor_position'
			/** The display the answer is to be relative to, as for the pointer actions below. */
			readonly display?: string
	  }
	| {
			readonly type: 'mouse_move'
			readonly to: Point
			/**
			 * {@link DisplayInfo.id} of the display the points are relative to, on this and the other
			 * pointer actions. Sent only to a host with {@link ComputerUseCapabilities.displays}.
			 */
			readonly display?: string
	  }
	| {
			readonly type: 'mouse_click'
			readonly at: Point
			readonly button: MouseButton
			/**
			 * Clicks in a row at `at`: 2 is a double-click. Absent means 1, and the
			 * tool sends it only above 1, only with the left button, and only to a
			 * host whose {@link ComputerUseCapabilities.maxClickCount} allows it.
			 */
			readonly count?: 1 | 2 | 3
			readonly display?: string
	  }
	| {
			readonly type: 'mouse_drag'
			readonly from: Point
			readonly to: Point
			readonly button: MouseButton
			readonly display?: string
	  }
	| {
			readonly type: 'scroll'
			readonly at: Point
			readonly direction: ScrollDirection
			readonly amount: number
			readonly display?: string
	  }
	| { readonly type: 'type_text'; readonly text: string }
	| { readonly type: 'key'; readonly keys: string }

export function assertComputerUseActionType(type: ComputerUseAction['type']): void {
	switch (type) {
		case 'screenshot':
		case 'cursor_position':
		case 'mouse_move':
		case 'mouse_click':
		case 'mouse_drag':
		case 'scroll':
		case 'type_text':
		case 'key':
			return
		default: {
			const _exhaustive: never = type
			throw new Error(`Unknown ComputerUseAction type: ${_exhaustive}`)
		}
	}
}

// ---------------------------------------------------------------------------
// Action result — discriminated union matching action types that return data
// ---------------------------------------------------------------------------

export type ComputerUseResult =
	| { readonly type: 'screenshot'; readonly result: ScreenshotResult }
	| { readonly type: 'cursor_position'; readonly point: Point }
	| {
			readonly type: 'ok'
			/** Set by a host that can tell more than "the call returned". */
			readonly delivery?: ActionDelivery
			readonly retrySafety?: ActionRetrySafety
			readonly detail?: string
			/** As {@link WindowInputResult.interrupted}. */
			readonly interrupted?: true
	  }

/**
 * A state-changing desktop action started, but its subprocess did not report
 * a clean completion. The desktop may already have changed, so treating this
 * as an ordinary failure and automatically replaying the action is unsafe.
 *
 * Host packages throw an error carrying this shape. The SDK recognises it
 * structurally so separately installed host and SDK versions do not need to
 * share an error constructor identity.
 */
export interface ComputerUseOutcomeUnknown {
	readonly code: 'computer_use_outcome_unknown'
	readonly action: ComputerUseAction['type']
	readonly outcome: 'unknown'
	readonly retrySafety: 'unsafe'
	readonly timedOut: boolean
	readonly exitCode: number
	readonly message: string
}

// ---------------------------------------------------------------------------
// Host interface — the core abstraction. Mirrors Sandbox/SandboxProvider shape.
// Implementations live outside @namzu/sdk (e.g. @namzu/computer-use).
// ---------------------------------------------------------------------------

export type ComputerUseTimingStage =
	| 'list_windows'
	| 'ui_snapshot'
	| 'capture_encode'
	| 'input_delivery'
	| 'verify_reads'
	| 'settle_wait'
	| 'foreground_gate'
	| 'local_check'

export type ComputerUseStageTimes = Partial<Record<ComputerUseTimingStage, number>>

export interface ComputerUseHost {
	/** Collect stage durations for the asynchronous work of one tool call. */
	withTiming?<T>(
		record: (stage: ComputerUseTimingStage, ms: number) => void,
		run: () => Promise<T>,
	): Promise<T>

	readonly id: string
	readonly capabilities: ComputerUseCapabilities

	getDisplayGeometry(): Promise<DisplayGeometry>
	/**
	 * Every display attached now, in a stable order. Offered to the model only
	 * with {@link ComputerUseCapabilities.displays}.
	 */
	listDisplays?(signal?: AbortSignal): Promise<readonly DisplayInfo[]>
	/**
	 * Points in `action` are physical pixels relative to the display it names,
	 * else to the display of the most recent capture; a `screenshot` result
	 * carries the captured display in {@link ScreenshotResult.display}.
	 *
	 * Every method that reaches the desktop takes a trailing `signal`: the
	 * tool call's cancellation (the user interrupted the turn). On abort a host
	 * stops waiting for the desktop and answers at once. An action that may
	 * already have been sent answers `delivered_unverified` with `retrySafety:
	 * 'unsafe'`; one that provably was not answers `not_delivered` with
	 * `'safe'`. A read throws.
	 */
	execute(action: ComputerUseAction, signal?: AbortSignal): Promise<ComputerUseResult>

	/**
	 * The visible, titled top-level windows, front to back where the platform
	 * knows the order. Offered to the model only with
	 * {@link ComputerUseCapabilities.windows}.
	 */
	listWindows?(signal?: AbortSignal): Promise<readonly WindowInfo[]>
	/**
	 * Runs a read made only for a check of the caller's own. Nobody is shown what it returns, so a
	 * host that holds input back once the person has acted since the last look does not count it as a
	 * look.
	 */
	readForCheck?<T>(read: () => Promise<T>): Promise<T>
	/**
	 * Windows the person has that are not on screen: minimised, or on another desktop. Listed only
	 * where {@link listWindows} leaves them out. {@link focusWindow} brings one back.
	 *
	 * @experimental
	 */
	listAwayWindows?(signal?: AbortSignal): Promise<readonly WindowInfo[]>

	/**
	 * Bring a window to the front, restoring it when minimized. Offered only
	 * with {@link ComputerUseCapabilities.windows}.
	 */
	focusWindow?(id: string, signal?: AbortSignal): Promise<FocusWindowResult>
	/**
	 * The model's turn `turnId` is making a tool call. A host that keeps state
	 * per turn (an Escape stop, refused permissions) starts a new one when the
	 * id changes.
	 */
	beginTurn?(turnId: string): void
	/**
	 * The model's turn ended or was interrupted. A host releases anything it
	 * holds for the turn: a lease on the screen, an input monitor, a window it
	 * moved forward.
	 */
	endTurn?(): void | Promise<void>
	/** Monotonic revision advanced when the person intervenes during a computer-use turn. */
	readonly interventionRevision?: number
	/** Recheck physical intervention before using a frame to continue. */
	checkIntervention?(): Promise<void>
	/** Exclude interaction with a Namzu permission prompt from intervention detection. */
	duringInterventionPrompt?<T>(work: () => Promise<T>): Promise<T>
	/** Capture a named window. Never silently replace a failed capture with the desktop. */
	captureWindow?(
		id: string,
		signal?: AbortSignal,
		options?: WindowCaptureOptions,
	): Promise<WindowScreenshotResult>
	/** Return a named window frame started after the given Date.now() timestamp, or capture immediately. */
	freshWindowFrame?(
		id: string,
		after: number,
		signal?: AbortSignal,
		options?: Pick<WindowCaptureOptions, 'record'>,
	): Promise<WindowScreenshotResult>
	/**
	 * Act in the PNG pixel space of `captureId`. The host must verify the
	 * capture is current and still belongs to the same process/window before
	 * dispatching input. No implicit fallback to display input is permitted.
	 */
	// `void` stays in the union: a host that returns nothing (`Promise<void>`) must keep compiling.
	executeWindow?(
		captureId: string,
		action: WindowInputAction,
		signal?: AbortSignal,
		// biome-ignore lint/suspicious/noConfusingVoidType: widening an existing `Promise<void>` return
	): Promise<void | WindowInputResult>
	/**
	 * Capture one region of a display at full physical resolution: `display`
	 * ({@link DisplayInfo.id}), else the current one. `rect` is display-relative
	 * physical pixels; the result's `width` and `height` are the region's. Used
	 * by `zoom` when {@link ComputerUseCapabilities.regionCapture} is set.
	 */
	captureRegion?(rect: Rect, signal?: AbortSignal, display?: string): Promise<ScreenshotResult>
	/**
	 * Every area of the screen a window takes up now, so that the applications the person put off
	 * limits can be left out of pictures: dialogs, menus and floating panels too, covered windows
	 * included, minimised ones not. A host without it is asked {@link ComputerUseHost.listWindows}.
	 * Rejects where the places of windows cannot be read.
	 */
	listScreenAreas?(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	/**
	 * The accessibility tree of one window, or of the focused window when
	 * `windowId` is omitted. With `options.root` only that element's subtree is
	 * read. Offered only with {@link ComputerUseCapabilities.uiTree}.
	 *
	 * @experimental
	 */
	uiSnapshot?(
		windowId?: string,
		options?: UiSnapshotOptions,
		signal?: AbortSignal,
	): Promise<UiSnapshot>
	/**
	 * Act on an element from an earlier {@link uiSnapshot}. `value` is the text
	 * for `set_value`. Offered only with {@link ComputerUseCapabilities.uiTree}.
	 *
	 * @experimental
	 */
	uiAct?(
		ref: string,
		action: UiElementAction,
		value?: string,
		signal?: AbortSignal,
	): Promise<UiActResult>

	/**
	 * Invoke a visible control without changing window focus. Immediately before dispatch,
	 * the host must freshly hit-test the control's position and verify the exact referenced
	 * control and its window. If it cannot establish that match it must refuse the action.
	 *
	 * @experimental
	 */
	invokeVisible?(ref: string, signal?: AbortSignal): Promise<UiActResult>

	/**
	 * Choose the file at `path` in the open or save panel of a window, without coordinates or a key
	 * shortcut. Offered only with
	 * {@link ComputerUseCapabilities.filePanel}.
	 *
	 * @experimental
	 */
	uiPickFile?(
		path: string,
		options?: { readonly windowId?: string },
		signal?: AbortSignal,
	): Promise<UiPickFileResult>

	/**
	 * Name one window for a single click without capturing it. `captureId` follows the same rules as
	 * the one of a window capture. The host must refuse any other input that names it, and must check
	 * the window and the point itself right before it sends the click.
	 *
	 * @experimental
	 */
	bindWindow?(windowId: string, signal?: AbortSignal): Promise<WindowBinding>

	/**
	 * Wait until the window the last action went to has stopped changing,
	 * instead of the tool sleeping a fixed {@link ComputerUseSettleRequest.budgetMs}
	 * before it takes the screenshot it returns. A host that is told by the
	 * window itself (events, not polling) answers as soon as a change was
	 * seen and the window has been quiet for a moment, and after the whole
	 * budget when nothing changed at all. It takes longer than the budget, up
	 * to {@link ComputerUseSettleRequest.maxMs}, only while it can see that the
	 * window is still changing or loading, or that its application does not
	 * answer.
	 *
	 * Resolve `undefined` (or reject) when the host cannot say; the tool then
	 * sleeps the fixed time as it always did. A host that omits this method
	 * keeps the fixed wait.
	 */
	settle?(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined>

	initialize?(): Promise<void>
	dispose?(): Promise<void>
}

/** What the tool asks of {@link ComputerUseHost.settle}. */
export interface ComputerUseSettleRequest {
	/** The window the batch acted in, when it acted in one; absent for display input. */
	readonly windowId?: string
	/** The most the tool is willing to wait, in milliseconds (its `settleMs`). */
	readonly budgetMs: number
	/**
	 * The most it may take in all where the window is still changing or loading, or its application
	 * does not answer, at the end of `budgetMs`. Absent, `budgetMs` is the limit.
	 */
	readonly maxMs?: number
}

/** What {@link ComputerUseHost.settle} reports. */
export interface ComputerUseSettleResult {
	/** How long the host waited, in milliseconds. */
	readonly waitedMs: number
	/** Whether the window changed at all while it waited. */
	readonly changed: boolean
	/**
	 * The window was still changing or loading, or its application still did not answer, when the
	 * wait ended: what is looked at next may not be what the input leads to.
	 */
	readonly unfinished?: true
}
