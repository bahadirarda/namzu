// A small ZIP writer for the app archive: deflate, one entry per file, sizes under 4 GiB.
// The helper reads it with a plain zip reader (crates/namzu-updater), so nothing exotic is used:
// no data descriptors, no zip64, UTF-8 names (general purpose flag bit 11), forward slashes.
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs'
import { crc32, deflateRawSync } from 'node:zlib'

const LIMIT = 0xffff_ffff

/** DOS date/time for a fixed instant, so the same tree always gives the same archive bytes. */
const DOS_TIME = 0
const DOS_DATE = (2026 - 1980) << 9 | (1 << 5) | 1

function localHeader(name, crc, compressed, size, method) {
	const header = Buffer.alloc(30)
	header.writeUInt32LE(0x04034b50, 0)
	header.writeUInt16LE(20, 4)
	header.writeUInt16LE(0x0800, 6)
	header.writeUInt16LE(method, 8)
	header.writeUInt16LE(DOS_TIME, 10)
	header.writeUInt16LE(DOS_DATE, 12)
	header.writeUInt32LE(crc, 14)
	header.writeUInt32LE(compressed, 18)
	header.writeUInt32LE(size, 22)
	header.writeUInt16LE(name.length, 26)
	header.writeUInt16LE(0, 28)
	return Buffer.concat([header, name])
}

function centralHeader(name, crc, compressed, size, method, offset) {
	const header = Buffer.alloc(46)
	header.writeUInt32LE(0x02014b50, 0)
	header.writeUInt16LE(20, 4)
	header.writeUInt16LE(20, 6)
	header.writeUInt16LE(0x0800, 8)
	header.writeUInt16LE(method, 10)
	header.writeUInt16LE(DOS_TIME, 12)
	header.writeUInt16LE(DOS_DATE, 14)
	header.writeUInt32LE(crc, 16)
	header.writeUInt32LE(compressed, 20)
	header.writeUInt32LE(size, 24)
	header.writeUInt16LE(name.length, 28)
	header.writeUInt32LE(0o100644 << 16 >>> 0, 38)
	header.writeUInt32LE(offset, 42)
	return Buffer.concat([header, name])
}

/**
 * Writes `entries` ([{ name, file }], `name` relative with `/`) to `out`. Files are read one at a
 * time, so memory holds the largest file, not the tree.
 */
export function writeZip(out, entries) {
	const fd = openSync(out, 'w')
	const central = []
	let offset = 0
	try {
		for (const { name, file } of entries) {
			if (name.startsWith('/') || name.includes('..') || name.includes('\\'))
				throw new Error(`refusing archive name ${name}`)
			const data = readFileSync(file)
			const nameBytes = Buffer.from(name, 'utf8')
			const crc = crc32(data)
			let method = 8
			let body = deflateRawSync(data, { level: 6 })
			if (body.length >= data.length) {
				method = 0
				body = data
			}
			if (data.length > LIMIT || offset + body.length > LIMIT)
				throw new Error(`${name} does not fit a plain zip`)
			const header = localHeader(nameBytes, crc, body.length, data.length, method)
			central.push(centralHeader(nameBytes, crc, body.length, data.length, method, offset))
			writeSync(fd, header)
			writeSync(fd, body)
			offset += header.length + body.length
		}
		const directory = Buffer.concat(central)
		writeSync(fd, directory)
		const end = Buffer.alloc(22)
		end.writeUInt32LE(0x06054b50, 0)
		end.writeUInt16LE(central.length, 8)
		end.writeUInt16LE(central.length, 10)
		end.writeUInt32LE(directory.length, 12)
		end.writeUInt32LE(offset, 16)
		writeSync(fd, end)
	} finally {
		closeSync(fd)
	}
}
