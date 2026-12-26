/**
 * Which blocks of code in a reply can be run from their box: one line of shell, as it is seen.
 * The person runs it by pressing; nothing here runs anything by itself.
 */
const SHELL_LANGUAGES = new Set(['bash', 'sh', 'shell', 'shellscript', 'zsh'])

/** Characters that are not seen where they stand: the line shown would not be the line typed. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}]|(?:[\p{Mn}\p{Me}]\p{Mc}*){9,}/u

/** The command a block holds, or nothing when its box offers no run. */
export function runnableCommand(language: string, text: string): string | undefined {
	if (!SHELL_LANGUAGES.has(language.toLowerCase())) return undefined
	const command = text.trimEnd()
	if (!command || /[\r\n]/.test(command) || command.trimStart().startsWith('#')) return undefined
	// A backslash at the end asks the shell for another line.
	if (command.endsWith('\\')) return undefined
	return UNSEEN.test(command) ? undefined : command
}
