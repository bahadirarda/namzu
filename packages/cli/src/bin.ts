#!/usr/bin/env node

import { fileURLToPath } from 'node:url'

// First, for its effect: the compile cache covers only the modules loaded after it.
import './compile-cache-enable.js'

// Optional packages that declare the SDK as a peer get the bundle's copy, not a second one.
import './sdk-peer-enable.js'

// Then the filter, which must be in place before anything below can load
// `node:sqlite`.
import './warning-filter.js'

// NO_COLOR as the renderer's colour library understands it; before anything that loads that library.
import './no-color-env.js'

// An engine the app starts for the conversation on screen tells that one before it loads the rest.
// Its name is dropped first of all: nothing this process starts may take it for its own.
const firstRead = process.env.NAMZU_FIRST_READ
Reflect.deleteProperty(process.env, 'NAMZU_FIRST_READ')
if (firstRead)
	await import('./commands/desktop-first-read.js')
		.then((first) => first.tellFirstRead(firstRead))
		.catch(() => {})

// Loaded here and not imported above: a static import is read with the file that holds it, before
// the cache is on, and in the bundled build would be merged into this very file.
const { main } = await import('./bin-main.js')

// Preserve source loaders and alternate installations when the public command differs.
await main(fileURLToPath(import.meta.url))
