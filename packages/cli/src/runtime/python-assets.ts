/**
 * Where the terminal downloads the document runtime from. Nothing is published yet, so every
 * consumer treats `undefined` as "not published yet" and says so plainly.
 */
export const RUNTIME_ASSET_BASE: string | undefined = undefined

export const RUNTIME_NOT_PUBLISHED =
	'The document runtime is not published yet. Desktop installs include it; the terminal download arrives with the next release.'
