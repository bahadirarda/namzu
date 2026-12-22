import type { MenuCommand } from '../shared/protocol.js'

/** A menu or tray row that no window took in this long is dropped, so it never acts later by itself. */
export const MENU_COMMAND_KEPT_MS = 60_000

/** The longest Quick Entry line Namzu starts a conversation from. */
export const QUICK_ENTRY_MAX_LENGTH = 4000

export interface PendingEntries {
	/** Lines typed into Quick Entry, oldest first. */
	quickEntries: string[]
	/** A global voice shortcut was pressed. */
	voice: boolean
	/** The Computer Use shortcut was pressed while there was no bar. */
	computerUse?: true
	/** Menu and tray rows the person chose, oldest first. */
	commands?: MenuCommand[]
}

/**
 * What a global shortcut, a menu or the tray asked of the app window. A window that does not exist yet cannot be told
 * anything, so the request waits here and the window asks for it once it is up.
 */
export class PendingQueue {
	private lines: string[] = []
	private voice = false
	private computerUse = false
	private commands: { command: MenuCommand; at: number }[] = []

	/** Keep a line from Quick Entry; returns whether anything was kept. */
	addLine(text: string): boolean {
		const line = text.trim().slice(0, QUICK_ENTRY_MAX_LENGTH)
		if (!line) return false
		this.lines.push(line)
		return true
	}

	addVoice(): void {
		this.voice = true
	}

	addComputerUse(): void {
		this.computerUse = true
	}

	addCommand(command: MenuCommand, now = Date.now()): void {
		this.commands.push({ command, at: now })
	}

	take(now = Date.now()): PendingEntries {
		const commands = this.commands
			.filter((item) => now - item.at < MENU_COMMAND_KEPT_MS)
			.map((item) => item.command)
		const taken: PendingEntries = {
			...(commands.length ? { commands } : {}),
			quickEntries: this.lines,
			voice: this.voice,
			...(this.computerUse ? { computerUse: true as const } : {}),
		}
		this.lines = []
		this.voice = false
		this.computerUse = false
		this.commands = []
		return taken
	}
}
