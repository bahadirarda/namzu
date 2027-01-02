import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
	PINNED_APP_BUILDER_LIB,
	patchSection,
	patchTemplate,
	patchedMarker,
	sectionMarker,
} from '../patch-installer-template.mjs'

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
	// The layout check: the launcher, the pointer and the version folder with its program, archive,
	// feed file and ready marker; the uninstaller is checked by NamzuVerify itself.
	const root = fn('NamzuVerifyRoot')
	for (const file of ['${APP_EXECUTABLE_FILENAME}', 'current.json', 'Namzu-app.exe', 'resources\\app.asar', 'resources\\app-update.yml', '.ready'])
		assert.ok(root.includes(file), `verify must check ${file}`)
	assert.match(root, /NAMZU_MIN_EXE_BYTES/)
	assert.match(root, /NAMZU_MIN_LAUNCHER_BYTES/)
	const verifier = fn('NamzuVerify')
	assert.match(verifier, /Call NamzuVerifyRoot/)
	assert.ok(verifier.includes('${UNINSTALL_FILENAME}'))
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
		assert.match(lines[start], /Function NamzuMoveAside|!macro customInstall|!macro customUnInstall/)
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

test('stage mode is entered before the single-instance check and touches only the two sibling folders', () => {
	const pre = macro('preInit')
	assert.match(pre, /TestParameter\} \$R0 "stage"/)
	assert.match(pre, /Call NamzuStage/)
	const stage = fn('NamzuStage')
	// Nothing outside the siblings: no install folder, registry write, shortcut or process.
	for (const forbidden of [
		/\$INSTDIR/,
		/WriteReg/,
		/DeleteReg/,
		/CreateShortCut/,
		/taskkill/i,
		/nsExec/,
		/namzuEndLeftovers/,
		/Call NamzuMoveAside/,
	])
		assert.doesNotMatch(stage, forbidden)
	// The checks come before the rename, and the rename to the final name is the last step before Quit.
	assert.ok(stage.indexOf('DriveSpace') < stage.indexOf('Nsis7z::Extract'))
	assert.ok(stage.indexOf('Nsis7z::Extract') < stage.indexOf('Call NamzuVerifyStaged', stage.indexOf('Nsis7z::Extract')))
	const rename = stage.indexOf('Rename "$0.staging" "$0.update-${VERSION}"')
	assert.notEqual(rename, -1)
	assert.ok(stage.indexOf('Call NamzuVerifyStaged', stage.indexOf('Nsis7z::Extract')) < rename)
	const tail = stage.slice(rename)
	assert.match(tail, /SetErrorLevel 0\s+Quit/)
	assert.doesNotMatch(tail.slice(tail.indexOf('Quit')), /Rename|RMDir|WriteReg|Nsis7z/)
	// Every way out other than success ends with a non-zero level.
	assert.equal((stage.match(/Quit/g) ?? []).length, (stage.match(/SetErrorLevel/g) ?? []).length)
})

test('the staged copy is swapped in only after the old copy was moved aside, and falls back to unpacking', () => {
	const hook = macro('customInstallStagedApp')
	assert.match(hook, /Call NamzuSwapStaged/)
	assert.match(hook, /Goto namzuStagedDone/)
	const swap = fn('NamzuSwapStaged')
	assert.ok(swap.indexOf('$namzuMoved != "1"') < swap.indexOf('Rename "$namzuStageDir" "$INSTDIR"'))
	assert.ok(swap.indexOf('Call NamzuVerifyStaged') < swap.indexOf('Rename "$namzuStageDir" "$INSTDIR"'))
	// A failed rename leaves an install folder for the normal unpacking.
	assert.match(swap, /CreateDirectory "\$INSTDIR"/)
	// The swap never writes outside the install section's own steps, and the verify after it is unchanged.
	const init = macro('customInit')
	assert.ok(init.indexOf('Call NamzuMoveAside') !== -1)
	const verifier = fn('NamzuVerifyStaged')
	assert.match(verifier, /Call NamzuVerifyRoot/)
	assert.doesNotMatch(verifier, /UNINSTALL_FILENAME/)
})

test('the swap clears what the template wrote into the install folder before it renames onto it', () => {
	// The template writes uninstallerIcon.ico into the folder before the hook runs, so the folder is
	// never empty there; a rename onto it fails and the swap used to fall back to unpacking every time.
	const swap = fn('NamzuSwapStaged')
	const clear = swap.indexOf('Delete "$INSTDIR\\*.*"')
	assert.ok(clear !== -1, 'loose files in the install folder are deleted first')
	assert.ok(clear < swap.indexOf('RMDir "$INSTDIR"'))
	assert.ok(swap.indexOf('RMDir "$INSTDIR"') < swap.indexOf('Rename "$namzuStageDir" "$INSTDIR"'))
	assert.doesNotMatch(swap, /RMDir \/r "\$INSTDIR"/, 'never removes a folder tree of the install folder')
	// A busy folder is retried before the fallback.
	assert.match(swap, /try \$namzuTry of 5/)
})

test('a finished install leaves no staged copy and says when the previous copy is started again', () => {
	const after = macro('customInstall')
	assert.match(after, /RMDir \/r "\$INSTDIR\.update-\$\{VERSION\}"/)
	assert.match(fn('NamzuStartOld'), /starting the previous copy again/)
})

test('the uninstaller removes what an update leaves beside the install folder', () => {
	const un = macro('customUnInstall')
	for (const suffix of ['.staging', '.old', '.failed', '.update-*'])
		assert.ok(un.includes(`$INSTDIR${suffix}`), `customUnInstall must remove ${suffix}`)
})

test('a newer version is installed beside a layout install, whose own uninstaller is not run', () => {
	const decide = fn('NamzuDecideBeside')
	assert.match(decide, /VersionCompare\} "\$\{VERSION\}" "\$namzuCurrent"/)
	assert.match(decide, /\$\{If\} \$0 != 1/)
	assert.match(fn('NamzuMoveAside'), /Call NamzuDecideBeside/)
	const remove = macro('customRemoveOldCopy')
	assert.match(remove, /\$\{If\} \$namzuBeside != "1"\s+!insertmacro uninstallOldVersion SHELL_CONTEXT/)
	assert.match(macro('customInstallStagedApp'), /Call NamzuPlaceBeside\s+Goto namzuStagedDone/)
})

test('an install beside switches current.json only after the new copy is verified', () => {
	const place = fn('NamzuPlaceBeside')
	// The new copy is checked where it was unpacked before anything goes into the install folder.
	assert.ok(place.indexOf('Call NamzuVerifyRoot') < place.indexOf('Rename "$namzuSide\\app-${VERSION}"'))
	assert.doesNotMatch(place, /FileOpen|WriteReg|DeleteReg|Rename[^\n]*current\.json/)
	assert.match(place, /MoveFileExW/)
	const install = macro('customInstall')
	assert.ok(install.indexOf('Call NamzuVerify') < install.indexOf('Call NamzuSwitchCurrent'))
	const pointer = fn('NamzuSwitchCurrent')
	assert.match(pointer, /"previous":"\$namzuCurrent","state":"trial"/)
	// The running version's folder is never removed or renamed by these steps.
	for (const name of ['NamzuPlaceBeside', 'NamzuSwitchCurrent', 'NamzuGiveUpBeside'])
		assert.doesNotMatch(fn(name), /(RMDir|Rename)[^\n]*app-\$namzuCurrent/)
})

test('the template patch applies to the pinned template, once, and refuses a template that moved', () => {
	// Resolved the way the build resolves it, wherever pnpm keeps its store.
	const builderEntry = createRequire(new URL('../../package.json', import.meta.url)).resolve('electron-builder')
	const lib = dirname(createRequire(builderEntry).resolve('app-builder-lib/package.json'))
	assert.equal(
		JSON.parse(readFileSync(join(lib, 'package.json'), 'utf8')).version,
		PINNED_APP_BUILDER_LIB,
		'the pinned app-builder-lib is not installed; run pnpm install',
	)
	const template = readFileSync(join(lib, 'templates', 'nsis', 'include', 'extractAppPackage.nsh'), 'utf8')
	// Written for the stock template: the install in the pnpm tree is the unpatched one.
	const first = patchTemplate(template)
	assert.ok(first.changed || template.includes(patchedMarker))
	const patched = first.text
	assert.match(patched, /!insertmacro customInstallStagedApp/)
	assert.match(patched, /namzuStagedDone:/)
	assert.match(patched, /SetOutPath "\$INSTDIR"\s+Nsis7z::Extract/)
	// A second run changes nothing; a template that lost an anchor is refused.
	assert.equal(patchTemplate(patched).changed, false)
	assert.throws(() => patchTemplate('!macro extractEmbeddedAppPackage\n!macroend\n'), /anchor/)
	// The hooks the patch calls exist in the include, and the jump target is the label the patch writes.
	assert.match(macro('customInstallStagedApp'), new RegExp(`Goto ${patchedMarker}`))

	const section = readFileSync(join(lib, 'templates', 'nsis', 'installSection.nsh'), 'utf8')
	const hooked = patchSection(section)
	assert.ok(hooked.changed || section.includes(sectionMarker))
	assert.match(hooked.text, /!ifmacrodef customRemoveOldCopy\s+!insertmacro customRemoveOldCopy\s+!else/)
	assert.equal(patchSection(hooked.text).changed, false)
	assert.throws(() => patchSection('!include installer.nsh\n'), /anchor/)
})

test('the installer jobs patch the template after installing electron-builder', () => {
	const root = fileURLToPath(new URL('../../../../', import.meta.url))
	for (const file of ['.github/workflows/desktop-install-smoke.yml', '.github/workflows/desktop-release.yml']) {
		const text = readFileSync(join(root, file), 'utf8')
		const install = text.indexOf('npm install --save-exact --ignore-scripts --no-audit --no-fund "electron-builder@')
		const patch = text.indexOf('patch-installer-template.mjs')
		const build = text.indexOf('electron-builder\\cli.js')
		assert.ok(install !== -1 && patch > install && build > patch, `${file} must patch between install and build`)
	}
	const release = readFileSync(join(root, 'scripts/release.mjs'), 'utf8')
	assert.match(release, /patch-installer-template\.mjs tools/)
})

test('a macro that is expanded in both the installer and the uninstaller defines no label of its own', () => {
	// makensis 3.0.4.1 cannot resolve a label made from ${__LINE__} in an uninstall section
	// ("could not resolve label namzuParentLoop_157.4.6"); a LogicLib loop has no label to resolve.
	const parent = block(/^!macro namzuParent\b/, /^!macroend/)
	assert.doesNotMatch(parent, /^\s*[A-Za-z_]\w*\$?\{?[\w}]*:\s*$/m)
	assert.doesNotMatch(parent, /__LINE__/)
	assert.match(parent, /\$\{Do\}[\s\S]*\$\{Loop\}/)
})

test('a stage run is logged first and never ends a running program', () => {
	// The app runs the installer as "--stage /S" while it keeps working. Nothing on that path may
	// end a program: the stage branch quits inside preInit, before the template's own
	// running-app check (installSection.nsh) and before customInit, and the leftover sweep refuses
	// to run when the flag says this is a stage run.
	const pre = block(/^!macro preInit\b/, /^!macroend/)
	assert.match(pre, /GetParameters/)
	assert.match(pre, /StrCpy \$namzuStageRun "1"[\s\S]*namzuLog "run: stage mode[\s\S]*Call NamzuStage/)
	assert.match(pre, /StrCpy \$namzuStageRun "0"[\s\S]*namzuLog "run: install mode/)
	const ends = block(/^!macro namzuEndLeftovers\b/, /^!macroend/)
	assert.match(ends, /\$\{If\} \$namzuStageRun == "1"/)
	assert.ok(ends.indexOf('$namzuStageRun') < ends.indexOf('taskkill'), 'the stage guard must come before the kill')
	assert.match(ends, /namzuLog "end leftovers: ending/)
	// Stage mode ends in Quit on every path, so customInit (which sweeps) is never reached.
	const stage = block(/^    Function NamzuStage\b/, /^    FunctionEnd/)
	assert.doesNotMatch(stage, /namzuEndLeftovers|taskkill|NamzuMoveAside/)
	assert.match(source, /!insertmacro GetParameters/)
})

test('a layout install is never moved aside, and a flat one becomes the previous version', () => {
	const move = fn('NamzuMoveAside')
	// The layout check comes before the rename of the install folder.
	assert.ok(move.indexOf('current.json') < move.indexOf('Rename "$INSTDIR" "$INSTDIR.old"'))
	assert.ok(move.indexOf('Call NamzuReadOldVersion') < move.indexOf('Rename "$INSTDIR" "$INSTDIR.old"'))
	const install = macro('customInstall')
	// Verified first, then the flat copy is moved into the layout, then .old is removed if still there.
	const verify = install.indexOf('Call NamzuVerify')
	const migrate = install.indexOf('Rename "$INSTDIR.old" "$INSTDIR\\app-$namzuOldVersion"')
	const remove = install.indexOf('RMDir /r "$INSTDIR.old"')
	assert.ok(verify !== -1 && migrate !== -1 && remove !== -1)
	assert.ok(verify < migrate && migrate < remove)
	assert.match(install, /Namzu-app\.exe/)
	assert.match(install, /"previous":"\$namzuOldVersion"/)
})

test('the old version that becomes a folder name is plain text only', () => {
	const read = fn('NamzuReadOldVersion')
	for (const bad of ['"\\"', '"/"', '":"', '"*"', '"?"', '"<"', '">"', '"|"', '" "'])
		assert.ok(read.includes(`$2 == ${bad}`), `${bad} must be refused`)
	assert.match(read, /Two dots in a row/)
})
