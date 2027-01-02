// zod exports its error texts in every language it has as `z.locales`, from one index file that both
// `zod/v4/core` and the classic `z` re-export whole, so all of them are bundled and read at every
// start. Nothing that is bundled reads `z.locales`: English is what is said, and the classic `z` takes
// it from `locales/en.js` itself. The index file is answered with English alone, and the build stops
// when zod no longer has the files where this looks for them.
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

const LANGUAGE_INDEX = /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/
const ENGLISH = 'export { default as en } from "./en.js";'
// A file of any language but English, wherever zod keeps it.
const OTHER_LANGUAGE = /node_modules\/zod\/.*locales\/(?!(?:en|index)\.js$)/

/** @returns {import('esbuild').Plugin} */
export function zodInEnglishOnly() {
	return {
		name: 'zod-in-english-only',
		setup(b) {
			let answered = false
			b.initialOptions.metafile = true
			b.onLoad({ filter: LANGUAGE_INDEX }, (args) => {
				if (!readFileSync(args.path, 'utf8').split(/\r?\n/).includes(ENGLISH))
					throw new Error(`zod: ${args.path} no longer exports English as \`${ENGLISH}\`.`)
				answered = true
				return { contents: ENGLISH, loader: 'js', resolveDir: dirname(args.path) }
			})
			b.onEnd((result) => {
				if (result.errors.length > 0) return undefined
				const errors = []
				if (!answered)
					errors.push({ text: `zod: no module matched ${LANGUAGE_INDEX}; its language files moved.` })
				const other = Object.keys(result.metafile.inputs).filter((path) =>
					OTHER_LANGUAGE.test(path),
				)
				if (other.length > 0)
					errors.push({
						text: `zod: ${other.length} files of other languages are bundled again, the first ${other[0]}.`,
					})
				return { errors }
			})
		},
	}
}
