import { startPythonRuntimeCheck } from '../runtime/python-state.js'

/**
 * Vitest `setupFiles` entry (unit suite only): the shell tool waits once per process for the
 * Python runtime file check, and a resolved wait still yields a tick. A test that starts a
 * command and feeds its child synchronously must not see that first yield, so the check is
 * finished before any test body runs, as it is in an engine that has already started.
 */
await startPythonRuntimeCheck()
