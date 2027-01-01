export { SubprocessComputerUseHost } from './SubprocessComputerUseHost.js'
export type {
	ComputerUseBackendNotice,
	SubprocessComputerUseHostOptions,
	SubprocessComputerUseHostWindowsOptions,
} from './SubprocessComputerUseHost.js'
export type { Win32Backend } from './adapters/win32.js'
export type {
	LiveButton,
	LiveHeld,
	LiveHotkey,
	LiveInput,
	LiveInputOutcome,
	LiveKeySent,
	LiveModifier,
	LivePersonActivity,
	LivePersonCount,
	LivePersonKeys,
	LiveSurfacePress,
	LiveTargetAbout,
	LiveTextWindow,
} from './live-input.js'
export {
	LIVE_DRAG_MAX_LEG_MS,
	LIVE_DRAG_MAX_POINTS,
	LIVE_DRAG_MAX_TOTAL_MS,
	LIVE_DRAG_STOPS,
	LIVE_HOTKEYS,
	liveDragShape,
	liveTextWindowShape,
} from './live-input.js'
export { detectDisplayServer } from './detect/index.js'
export { planComputerUseHost, type PlanComputerUseHostOptions } from './plan.js'
export {
	ComputerUseOutcomeUnknownError,
	ComputerUseLockedError,
	ComputerUseOffError,
	ComputerUseStoppedError,
} from './errors.js'
export type { SubprocessComputerUseHostForegroundOptions } from './SubprocessComputerUseHost.js'
export type { PauseState } from './foreground/index.js'
export { RESUMED_LINE, pausedLine } from './presence/index.js'
export type { PauseReason } from './presence/index.js'
export {
	DEFAULT_TIMING as FOREGROUND_DEFAULT_TIMING,
	FOREGROUND_NEVER_TEXT,
} from './foreground/index.js'
export type {
	ForegroundAnswer,
	ForegroundApprover,
	ForegroundPolicy,
	ForegroundSubject,
	LadderTiming,
} from './foreground/index.js'

/**
 * The three failures a caller has to tell apart.
 *
 * They existed and were thrown from the first release, and none of them was
 * exported — so the only way to distinguish "the binary is not installed" from
 * "the command ran and failed" was to match on `err.message`, which is a
 * sentence this package is free to reword. The README documented them as an
 * error surface the whole time.
 *
 * `AdapterUnavailableError` also carries `missing`, the list of binaries to
 * install, which is the actionable half and was unreachable without the type.
 */
export {
	ActionCapabilityError,
	AdapterUnavailableError,
} from './adapters/types.js'
export { SpawnError } from './util/spawn.js'
export type { SpawnOptions, SpawnResult } from './util/spawn.js'
export { PRESENCE_ENV, SCREEN_SIGNAL_ENV, RunScope } from './presence/index.js'
export type {
	Presence,
	PresenceKind,
	PresenceMark,
	RunEndReason,
	RunListener,
	RunScopeOptions,
	RunState,
	ScreenSignal,
} from './presence/index.js'
export { A11Y_ENV, A11yError, MAC_HELPER_APP_ENV, MAC_HELPER_NAME } from './a11y/index.js'
export {
	createMacDictationHelper,
	createMacScreenAreaReader,
	DRAFT_CHECKS,
	DRAFT_OWNER_MISMATCH,
	DRAFT_PRESS_UNCONFIRMED,
	focusMacDraftAtPoint,
	holdMacDock,
	MAC_HOLD_KEYS,
	prepareMacClearDraft,
	prepareMacTerminalDraft,
	readMacDraftBoundary,
	readMacHelperPermissions,
	readMacSystemShortcuts,
	watchMacHoldKey,
	type MacA11yFactoryOptions,
	type MacDictationHelper,
	type MacDictationPlace,
	type MacDictationTarget,
	type MacHoldKey,
	type MacShortcut,
} from './a11y/macos.js'
export { macAccessibilityName } from './a11y/macos-permission-name.js'
export type {
	DictationHelper,
	DictationPlace,
	DictationTarget,
	DictationTypeRequest,
} from './dictation.js'
export {
	createWindowsDictationHelper,
	watchWindowsHoldKey,
	WINDOWS_HOLD_KEYS,
	type WindowsHoldKey,
} from './native/dictation.js'
export type {
	A11yAction,
	A11yChangeKind,
	A11yDisplay,
	A11yFingerprint,
	A11yIdentityRequest,
	A11yNode,
	A11yRect,
	A11yResolution,
	A11yResolveRequest,
	A11ySeq,
	A11ySnapshot,
	A11ySnapshotRequest,
	A11yWaitRequest,
	A11yWaitResult,
	A11yWindow,
	AccessibilityBackend,
} from './a11y/index.js'

/**
 * The controls a person uses, watched through the native Windows helper's read-only UI Automation
 * subscriptions. There is no key and no mouse button in what it reports, and a password field says
 * `secure` and never its text.
 */
export {
	NATIVE_HELPER_RELEASE,
	nativeHelperAsset,
	resolveManagedNativeHelper,
} from './native/provision.js'
export type {
	NativeHelperAssetPin,
	NativeHelperRelease,
	ResolvedNativeHelper,
	ResolveNativeHelperOptions,
} from './native/provision.js'
export { createNativeScreenAreaReader } from './native/areas.js'
export type { NativeWinProcessOptions } from './native/process.js'
export { NativeWatch } from './native/watch.js'
export type { NativeWatchOptions, NativeWatchStart, NativeWatching } from './native/watch.js'
export { NATIVE_WATCH_KINDS } from './native/protocol.js'
export type {
	NativeWatchEvent,
	NativeWatchKind,
	NativeWatchPollReply,
} from './native/protocol.js'

export {
	DEFAULT_TRAIL_LIMITS,
	TRAIL_FILE,
	TRAIL_OLDER_FILE,
	TRAIL_PICTURE_DIR,
	TrailRecorder,
	createTrailStore,
	formatTrailRow,
	readTrail,
} from './trail/index.js'
export type {
	TrailLimits,
	TrailMode,
	TrailPicture,
	TrailRecorderOptions,
	TrailRow,
	TrailSink,
	TrailVerdict,
} from './trail/index.js'
export { OCR_ENV } from './grounding/ocr.js'
export type { OcrEngine, OcrLine, OcrResult, OcrWord } from './grounding/ocr.js'
export { buildMarks, drawMarks, markPoint } from './grounding/marks.js'
export type { MarkSet } from './grounding/marks.js'
