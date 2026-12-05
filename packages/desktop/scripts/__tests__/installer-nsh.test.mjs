import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// A guard against edits, not a proof of behaviour: the move-aside, verify and delete steps of the
// installer include must keep their order. The behaviour is checked on Windows by
// scripts/install-smoke-update.ps1.
const source = readFileSync(fileURLToPath(new URL('../../build/installer.nsh', import.meta.url)), 'utf8')
const lines = source.split(/\r?\n/)

/** The text of one `Function name ... FunctionEnd` or `!macro name ... !macroend` block. */
function block(open, close) {
	const start = lines.findIndex((line) => open.test(line))
	assert.notEqual(start, -1, `missing ${open}`)
	const end = lines.findIndex((line, index) => index > start && close.test(line))
	assert.notEqual(end, -1, `unterminated ${open}`)
	return lines.slice(start, end + 1).join('\n')
}
const fn = (name) => block(new RegExp(`^\\s*Function ${name.replace('.', '\\.')}\\s*$`), /^\s*FunctionEnd\s*$/)
const macro = (name) => block(new RegExp(`^!macro ${name}\\b`), /^!macroend/)

test('the include defines the hooks the installer template calls', () => {
	for (const name of ['customHeader', 'customInit', 'customInstall']) macro(name)
	for (const name of ['.onInstFailed', 'NamzuMoveAside', 'NamzuRollback', 'NamzuVerify', 'NamzuLog'])
		fn(name)
})

test('the old folder is moved aside before the old uninstaller can run', () => {
	const init = macro('customInit')
	assert.ok(init.indexOf('namzuEndLeftovers') < init.indexOf('Call NamzuMoveAside'))
	const move = fn('NamzuMoveAside')
	assert.match(move, /Rename "\$INSTDIR" "\$INSTDIR\.old"/)
	// The uninstall entry is taken away only after the folder was renamed.
	assert.ok(move.indexOf('Rename "$INSTDIR" "$INSTDIR.old"') < move.indexOf('DeleteRegValue'))
	// A failed move changes nothing and starts the old copy again.
	assert.ok(move.indexOf('Call NamzuStartOld') < move.indexOf('Quit'))
})

test('the new copy is verified before the old one is deleted', () => {
	const install = macro('customInstall')
	const verify = install.indexOf('Call NamzuVerify')
	const rollback = install.indexOf('Call NamzuRollback')
	const remove = install.indexOf('RMDir /r "$INSTDIR.old"')
	assert.ok(verify !== -1 && rollback !== -1 && remove !== -1)
	assert.ok(verify < remove && rollback < remove)
	const verifier = fn('NamzuVerify')
	for (const file of ['${APP_EXECUTABLE_FILENAME}', 'resources\\app.asar', 'resources\\app-update.yml', '${UNINSTALL_FILENAME}'])
		assert.ok(verifier.includes(file), `verify must check ${file}`)
	assert.match(verifier, /NAMZU_MIN_EXE_BYTES/)
})

test('the install folder is deleted only to put the old copy back or to replace a broken one', () => {
	const offenders = []
	lines.forEach((line, index) => {
		if (!/RMDir \/r "\$INSTDIR"/.test(line)) return
		let start = index
		while (start > 0 && !/^\s*Function |^!macro /.test(lines[start])) start -= 1
		offenders.push(lines[start].trim())
	})
	for (const where of offenders)
		assert.match(where, /Function (NamzuRollback|NamzuMoveAside)/, `unexpected removal of $INSTDIR in ${where}`)
	// ".old" is removed only in the recovery of a finished run and after the verification.
	for (const [index, line] of lines.entries()) {
		if (!/RMDir \/r "\$INSTDIR\.old"/.test(line)) continue
		let start = index
		while (start > 0 && !/^\s*Function |^!macro /.test(lines[start])) start -= 1
		assert.match(lines[start], /Function NamzuMoveAside|!macro customInstall/)
	}
})

test('a failed install puts the old copy back and the callbacks are registered', () => {
	assert.match(fn('.onInstFailed'), /Call NamzuRollback/)
	const rollback = fn('NamzuRollback')
	assert.match(rollback, /Rename "\$INSTDIR\.old" "\$INSTDIR"/)
	assert.match(rollback, /Call NamzuRestoreRegistry/)
	assert.match(rollback, /Exec /)
})

test('every step is written to the installer log the app reads', () => {
	assert.match(fn('NamzuLog'), /namzu-updater\\installer\.log/)
})
