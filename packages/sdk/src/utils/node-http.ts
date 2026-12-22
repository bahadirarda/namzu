/**
 * Node's `http` module, fetched when something uses it.
 *
 * `import ... from 'node:http'` is not free the way other built-ins are: to build the list of its
 * exports Node reads every property of the module, and some of them load the built-in HTTP client.
 * `require` reads none, so a process that never serves or sends over plain HTTP pays nothing.
 */

import { createRequire } from 'node:module'

const requireBuiltin = createRequire(import.meta.url)

export function nodeHttp(): typeof import('node:http') {
	return requireBuiltin('node:http') as typeof import('node:http')
}
