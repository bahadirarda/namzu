/**
 * The notification request `tui.notificationMethod: auto` sends here: the
 * terminal's own protocol where it has one, the bell where it has none.
 *
 * The terminal is told from the environment. `TERM_PROGRAM` decides when it is
 * set; tmux puts its own name there, so inside tmux the variables the outer
 * terminal leaves behind are read instead.
 */

import type { TerminalNotificationMethod } from '../../config/schema.js'

type Env = Readonly<Record<string, string | undefined>>

type KnownTerminal = 'ghostty' | 'kitty' | 'iterm2' | 'warp' | 'wezterm' | 'other'

export interface ResolvedNotificationMethod {
	readonly method: Exclude<TerminalNotificationMethod, 'auto'>
	/** Wrap the request so tmux hands it to the terminal outside it. */
	readonly passthrough: boolean
}

const BY_TERM_PROGRAM: Readonly<Record<string, KnownTerminal>> = {
	ghostty: 'ghostty',
	kitty: 'kitty',
	iterm: 'iterm2',
	iterm2: 'iterm2',
	itermapp: 'iterm2',
	warp: 'warp',
	warpterminal: 'warp',
	wezterm: 'wezterm',
}

export function detectNotificationTerminal(env: Env): KnownTerminal {
	const program = env.TERM_PROGRAM
	if (program && program.toLowerCase() !== 'tmux') {
		const name = program.replace(/[ \-_.]/g, '').toLowerCase()
		return BY_TERM_PROGRAM[name] ?? 'other'
	}
	if (env.GHOSTTY_RESOURCES_DIR) return 'ghostty'
	if (env.WEZTERM_VERSION !== undefined || env.WEZTERM_EXECUTABLE !== undefined) return 'wezterm'
	if (
		env.ITERM_SESSION_ID !== undefined ||
		env.ITERM_PROFILE !== undefined ||
		env.ITERM_PROFILE_NAME !== undefined
	)
		return 'iterm2'
	if (env.KITTY_WINDOW_ID !== undefined || env.TERM?.includes('kitty')) return 'kitty'
	// These say which terminal is there, and none of them shows a notice.
	if (
		env.ALACRITTY_SOCKET !== undefined ||
		env.TERM === 'alacritty' ||
		env.KONSOLE_VERSION !== undefined ||
		env.GNOME_TERMINAL_SCREEN !== undefined ||
		env.VTE_VERSION !== undefined ||
		env.WT_SESSION !== undefined
	)
		return 'other'
	return env.TERM === 'xterm-ghostty' ? 'ghostty' : 'other'
}

/**
 * A method named in the settings is sent as it is. `auto` is resolved for the
 * terminal, and only then is a request wrapped for tmux (which forwards it when
 * its `allow-passthrough` option is on).
 */
export function resolveNotificationMethod(
	method: TerminalNotificationMethod,
	env: Env,
): ResolvedNotificationMethod {
	if (method !== 'auto') return { method, passthrough: false }
	const terminal = detectNotificationTerminal(env)
	const resolved =
		terminal === 'ghostty' || terminal === 'kitty'
			? terminal
			: terminal === 'other'
				? 'bel'
				: 'osc9'
	return {
		method: resolved,
		passthrough: resolved !== 'bel' && Boolean(env.TMUX || env.TMUX_PANE),
	}
}

export function tmuxPassthrough(sequence: string): string {
	return `\x1bPtmux;${sequence.replaceAll('\x1b', '\x1b\x1b')}\x1b\\`
}
