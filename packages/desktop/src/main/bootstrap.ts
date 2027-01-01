/**
 * The app's entry. Node keeps what it compiled of the main process's modules on disk, so a later
 * start reads that instead of compiling them again. It has to be on before they are loaded, which is
 * why the app itself is a second module; Electron waits for this one before it says it is ready.
 */
import nodeModule from 'node:module'
import { join } from 'node:path'
import { app } from 'electron'
import { keepCompiledCode } from './compile-cache.js'
import { isSelfCheck } from './self-check.js'

// A health check of a freshly unpacked version writes nothing, and above all removes nothing of the
// version that is in use.
if (!isSelfCheck(process.argv))
	keepCompiledCode({
		directory: join(app.getPath('userData'), 'compile-cache'),
		version: app.getVersion(),
		module: nodeModule,
	})

const loaded = import('./index.js')
// A launch that only asks about an old Namzu stops inside that module and never gets to its end.
// Electron becomes ready, and can show the question, only once this entry has ended. The flag is
// ASK_END_OLD_FLAG of single-instance.ts, written out: shared, it would be one more file to open at
// every start.
if (!process.argv.includes('--ask-end-old-namzu')) await loaded
