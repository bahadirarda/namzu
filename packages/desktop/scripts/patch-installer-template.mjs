// Gives electron-builder's NSIS template the hooks build/installer.nsh needs: a place to put an
// already unpacked copy in instead of unpacking, unpacking straight into the empty install folder
// instead of into a temp folder that is then copied, and a say over whether the old copy's
// uninstaller (which deletes the whole install folder) is run. The installer is built from an npm install of electron-builder (not from the pnpm
// tree), so this runs on that install:
//
//   node patch-installer-template.mjs <folder holding node_modules>
//
// It is pinned to one electron-builder version and refuses any other, and every anchor must be
// found exactly once, so a bump of the pin fails here and not in an installer that quietly lost
// its staged swap. A template that is already patched is left alone.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PINNED_APP_BUILDER_LIB = '26.17.0'
export const patchedMarker = 'namzuStagedDone'

/** The edit to templates/nsis/installSection.nsh: [anchor, replacement]. */
export const sectionEdits = [
	[
		`!insertmacro uninstallOldVersion SHELL_CONTEXT
!insertmacro handleUninstallResult SHELL_CONTEXT
`,
		`!ifmacrodef customRemoveOldCopy
  !insertmacro customRemoveOldCopy
!else
  !insertmacro uninstallOldVersion SHELL_CONTEXT
  !insertmacro handleUninstallResult SHELL_CONTEXT
!endif
`,
	],
]
export const sectionMarker = 'customRemoveOldCopy'

/** The edits to templates/nsis/include/extractAppPackage.nsh: [anchor, replacement]. */
export const edits = [
	[
		`  !insertmacro identify_package
  !insertmacro compute_files_for_current_arch
`,
		`  !insertmacro identify_package
  !ifmacrodef customInstallStagedApp
    !insertmacro customInstallStagedApp
  !endif
  !insertmacro compute_files_for_current_arch
`,
	],
	[
		`  !insertmacro custom_files_post_decompression
!macroend
`,
		`  !insertmacro custom_files_post_decompression
  !ifmacrodef customInstallStagedApp
    ${patchedMarker}:
  !endif
!macroend
`,
	],
	[
		`!macro extractUsing7za FILE
  Push $OUTDIR
`,
		`!macro extractUsing7za FILE
  !ifmacrodef customInstallStagedApp
    ; The install folder is empty here (the previous copy was moved aside and can be put back), so
    ; the files are written once, straight into it, instead of into a temp folder and copied.
    Push $OUTDIR
    SetOutPath "$INSTDIR"
    Nsis7z::Extract "\${FILE}"
    Pop $R0
    SetOutPath $R0
  !else
  Push $OUTDIR
`,
	],
	[
		`  DoneExtract7za:
!macroend`,
		`  DoneExtract7za:
  !endif
!macroend`,
	],
]

function applyEdits(text, list, marker) {
	if (text.includes(marker)) return { text, changed: false }
	let next = text
	for (const [anchor] of list) {
		const count = next.split(anchor).length - 1
		if (count !== 1) throw new Error(`the template has ${count} copies of an anchor, expected 1:\n${anchor}`)
	}
	for (const [anchor, replacement] of list) next = next.replace(anchor, () => replacement)
	return { text: next, changed: true }
}

export function patchTemplate(text) {
	return applyEdits(text, edits, patchedMarker)
}

export function patchSection(text) {
	return applyEdits(text, sectionEdits, sectionMarker)
}

export function patchInstalled(root) {
	const lib = join(root, 'node_modules', 'app-builder-lib')
	const version = JSON.parse(readFileSync(join(lib, 'package.json'), 'utf8')).version
	if (version !== PINNED_APP_BUILDER_LIB)
		throw new Error(`app-builder-lib is ${version}, this patch is written for ${PINNED_APP_BUILDER_LIB}`)
	const nsis = join(lib, 'templates', 'nsis')
	// Both are patched in memory first, so a template that moved leaves the install as it was.
	const patched = [
		[join(nsis, 'include', 'extractAppPackage.nsh'), patchTemplate],
		[join(nsis, 'installSection.nsh'), patchSection],
	].map(([file, patch]) => ({ file, ...patch(readFileSync(file, 'utf8')) }))
	for (const { file, text, changed } of patched) if (changed) writeFileSync(file, text)
	return patched.some(({ changed }) => changed)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const root = process.argv[2]
	if (!root) {
		console.error('usage: node patch-installer-template.mjs <folder holding node_modules>')
		process.exit(2)
	}
	try {
		console.log(patchInstalled(resolve(root)) ? 'patched the installer template' : 'the installer template was already patched')
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error))
		process.exit(1)
	}
}
