// The computer use driver (cua-driver, MIT) an installed Desktop carries, so computer use works the first
// time and offline: extra/computer-use/cua-driver/cua-driver.exe, taken from the pinned release archive
// in cua-driver-pin.json after both the archive and the executable inside it match their SHA-256.
// packages/computer-use pins the same build (provision.ts); a test holds the two to one another.
// stage-installer.mjs calls stageCuaDriver; electron-builder.yml packs extra/computer-use as
// resources/computer-use.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CUA_DRIVER_FOLDER } from './bundled-programs.mjs'
import { fetched, unzip } from './stage-toolchain.mjs'

export const CUA_DRIVER_PIN = JSON.parse(readFileSync(fileURLToPath(new URL('./cua-driver-pin.json', import.meta.url)), 'utf8'))

/** The pinned archive for a target, or undefined where no driver is carried (only Windows is). */
export function cuaDriverFor(target, pin = CUA_DRIVER_PIN) {
	const asset = pin[target.platform]?.[target.arch]
	if (!asset) return undefined
	return {
		...asset,
		file: asset.archive,
		url: `${pin.baseUrl}/${pin.tag}/${asset.archive}`,
		sha256: asset.archiveSha256,
	}
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

/**
 * Stage <out>/extra/computer-use/cua-driver for `target`. `archive` is for tests (a local file in place
 * of the download); a build downloads once into <out>/.download-cua and checks the pinned hashes.
 * Returns the staged size in bytes, or undefined where the target carries no driver.
 */
export async function stageCuaDriver(out, target, options = {}) {
	const pin = options.pin ?? CUA_DRIVER_PIN
	const asset = cuaDriverFor(target, pin)
	const root = join(out, 'extra/computer-use')
	rmSync(root, { recursive: true, force: true })
	mkdirSync(root, { recursive: true })
	if (!asset) {
		writeFileSync(join(root, 'README.txt'), `This build carries no computer use driver (no cua-driver build for ${target.platform}-${target.arch}).\n`)
		return undefined
	}
	const scratch = join(out, '.download-cua')
	mkdirSync(scratch, { recursive: true })
	try {
		const archive = await fetched(asset, scratch, options.archive)
		const unpacked = join(scratch, 'unpacked')
		mkdirSync(unpacked, { recursive: true })
		unzip(archive, unpacked)
		const exe = readdirSync(unpacked).find((name) => name.toLowerCase() === 'cua-driver.exe')
		if (!exe) throw new Error(`${asset.archive} has no cua-driver.exe.`)
		const source = join(unpacked, exe)
		if (sha256(source) !== asset.exeSha256)
			throw new Error(`The cua-driver.exe in ${asset.archive} does not match the pinned sha256 ${asset.exeSha256}.`)
		const folder = join(out, 'extra', CUA_DRIVER_FOLDER)
		mkdirSync(folder, { recursive: true })
		copyFileSync(source, join(folder, 'cua-driver.exe'))
		writeFileSync(
			join(folder, 'NAMZU-CUA-DRIVER.txt'),
			`cua-driver ${pin.version} (${pin.tag})\n${asset.url}\narchive sha256 ${asset.archiveSha256}\nsha256 ${asset.exeSha256}\ncua-driver is published by trycua (https://github.com/trycua/cua) under the MIT License.\n`,
		)
		if (!existsSync(join(folder, 'cua-driver.exe'))) throw new Error('cua-driver.exe was not staged.')
		return asset.exeSize
	} finally {
		rmSync(scratch, { recursive: true, force: true })
	}
}
