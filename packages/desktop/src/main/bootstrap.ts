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

await import('./index.js')
