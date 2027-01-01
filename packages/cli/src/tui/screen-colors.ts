/**
 * The renderer's colour library takes `COLORTERM=truecolor` at its word, also inside GNU screen, and no
 * `FORCE_COLOR` lowers what it found (that only sets the least it may draw). So its level is set here,
 * once it is loaded and before the first frame: 256 colours there. `tui/theme.ts` holds the same rule for
 * what picks its own colours. Imported for its effect by what renders.
 */

import chalk from 'chalk'
import { limitedByScreen } from './theme.js'

/** Lowers `renderer` to 256 colours where GNU screen is in front of a 24-bit terminal. */
export function limitRendererColors(
	env: NodeJS.ProcessEnv,
	renderer: { level: number } = chalk,
): void {
	if (limitedByScreen(env) && renderer.level > 2) renderer.level = 2
}

limitRendererColors(process.env)
