/**
 * Whether this terminal draws pictures the way `kitty.ts` asks it to: through
 * placeholder characters, which scroll with the text they stand in. Only a
 * terminal known to do that gets any of it; everywhere else the screen is what
 * it was without this module, and not one byte of the protocol is written.
 */

/** `0` turns the previews off. */
export const PICTURES_ENV = 'NAMZU_IMAGE_THUMBNAILS'

export interface PictureTerminal {
	readonly env: NodeJS.ProcessEnv
	readonly isTTY: boolean
	/** A session another process draws for: its screen is an emulator that keeps text only. */
	readonly hosted: boolean
}

export function picturesSupported({ env, isTTY, hosted }: PictureTerminal): boolean {
	if (!isTTY || hosted) return false
	if (env[PICTURES_ENV] === '0') return false
	// A multiplexer keeps its own cells and does not pass the pictures on.
	if (env.TMUX || env.TMUX_PANE || env.STY || env.ZELLIJ !== undefined) return false
	// The picture is named by the placeholder's exact colour, so colour must be whole.
	if (env.NO_COLOR || env.CI !== undefined) return false
	if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '3') return false
	// `TERM` alone decides: a terminal sets it for its own window. `TERM_PROGRAM` and the like are
	// inherited by an editor's or another program's terminal inside it, which draws no picture.
	return env.TERM === 'xterm-kitty' || env.TERM === 'xterm-ghostty'
}
