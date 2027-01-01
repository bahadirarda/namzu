// Stage the macOS screen control helper for the Mac app (see stage-installer.mjs): the same source
// computer use compiles on first use, built here so the person's Mac needs no compiler. It is its own
// app with its own bundle id, so macOS's permissions belong to it. electron-builder puts it into
// Contents/Helpers, where the app signs it with the rest (mac-sign.cjs).
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const computerUse = resolve(dirname(fileURLToPath(import.meta.url)), '../../computer-use')

/** The oldest macOS the helper runs on, as its Info.plist says. */
export const HELPER_MINIMUM_MACOS = '14.0'

export function swiftcArguments(target, source, executable) {
	const arch = target.arch === 'x64' ? 'x86_64' : 'arm64'
	return [
		'-O',
		'-swift-version',
		'5',
		'-target',
		`${arch}-apple-macos${HELPER_MINIMUM_MACOS}`,
		source,
		'-o',
		executable,
		'-framework',
		'AppKit',
		'-framework',
		'ApplicationServices',
		'-framework',
		'ScreenCaptureKit',
	]
}

/** Builds <out>/extra/mac-helper/Namzu Computer Use.app and returns its path and build stamp. */
export async function stageMacHelper(out, target, { run = execFileSync, helper } = {}) {
	const { MAC_HELPER_NAME, macHelperInfoPlist, macHelperSourceHash } =
		helper ?? (await import('../../computer-use/dist/a11y/macos-helper.js'))
	const source = join(computerUse, 'helper-macos', 'main.swift')
	const hash = macHelperSourceHash(readFileSync(source, 'utf8'))
	const app = join(out, 'extra/mac-helper', `${MAC_HELPER_NAME}.app`)
	const contents = join(app, 'Contents')
	mkdirSync(join(contents, 'MacOS'), { recursive: true })
	mkdirSync(join(contents, 'Resources'), { recursive: true })
	writeFileSync(join(contents, 'Info.plist'), macHelperInfoPlist(hash))
	copyFileSync(join(computerUse, 'helper-macos', 'ComputerUse.icns'), join(contents, 'Resources', 'ComputerUse.icns'))
	// The name the loader looks for (macos-helper.ts).
	const executable = join(contents, 'MacOS', 'NamzuComputerUse')
	run('swiftc', swiftcArguments(target, source, executable), { stdio: 'inherit' })
	return { app, hash }
}
