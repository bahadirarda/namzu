export {
	DEFAULT_TIMING,
	ForegroundLadder,
	STOPPED_TEXT,
	realClock,
	sameWindow,
} from './ladder.js'
export type {
	ForegroundLadderOptions,
	LadderClock,
	LadderTiming,
} from './ladder.js'
export { ScreenLease } from './lease.js'
export type { LeaseRecord } from './lease.js'
export { foregroundNote, guardForeground, interferenceNote } from './guard.js'
export {
	HELPER_BOOTSTRAP,
	WindowsInputMonitor,
	encodeHelperCommand,
	helperScriptLine,
} from './windows-monitor.js'
export type {
	BurstContext,
	EditTextRequest,
	EditTextResult,
	ForegroundAnswer,
	ForegroundApprover,
	ForegroundBlock,
	ForegroundBlockCode,
	ForegroundMonitor,
	ForegroundOutcome,
	ForegroundPolicy,
	ForegroundSubject,
	MonitorBurstEnd,
	MonitorState,
	PauseState,
	QuietOutcome,
	QuietTarget,
	MenuCommandRequest,
	MenuCommandResult,
	SelectItemRequest,
	SelectItemResult,
} from './types.js'
export { BurstInterrupted, FOREGROUND_NEVER_TEXT, PROTECTED_PROCESSES } from './types.js'
export {
	createWindowsForegroundLadder,
	screenLeasePath,
	windowsPathFor,
} from './windows.js'
export type { WindowsLadderOptions } from './windows.js'
