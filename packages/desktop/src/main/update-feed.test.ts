import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	BUILT_IN_FEED_BASE,
	archiveUrl,
	feedBaseFromAppUpdate,
	latestJsonUrl,
	parseLatestJson,
} from './update-feed.js'

const good = {
	schema: 1,
	version: '0.8.48',
	archive: { name: 'Namzu-app-0.8.48.zip', size: 1000, sha512: 'a'.repeat(128) },
	manifestDigest: 'b'.repeat(64),
}

describe('latest.json', () => {
	it('reads a good feed', () => {
		expect(parseLatestJson(JSON.stringify(good))?.archive.name).toBe('Namzu-app-0.8.48.zip')
	})
	it('refuses anything else', () => {
		const bad = [
			'',
			'[]',
			JSON.stringify({ ...good, schema: 2 }),
			JSON.stringify({ ...good, version: 'x' }),
			JSON.stringify({ ...good, archive: { ...good.archive, name: '../x.zip' } }),
			JSON.stringify({ ...good, archive: { ...good.archive, name: 'a/b.zip' } }),
			JSON.stringify({ ...good, archive: { ...good.archive, size: 0 } }),
			JSON.stringify({ ...good, archive: { ...good.archive, sha512: 'zz' } }),
			JSON.stringify({ ...good, manifestDigest: 'short' }),
		]
		for (const text of bad) expect(parseLatestJson(text)).toBeUndefined()
	})
	it('builds urls next to the feed folder', () => {
		const base = feedBaseFromAppUpdate(
			'provider: generic\nurl: https://example.test/x/desktop-latest/\n',
		)
		expect(base).toBe('https://example.test/x/desktop-latest/')
		expect(latestJsonUrl(base as string)).toBe('https://example.test/x/desktop-latest/latest.json')
		expect(archiveUrl(base as string, 'a.zip')).toBe('https://example.test/x/desktop-latest/a.zip')
		expect(feedBaseFromAppUpdate('url: ftp://x/')).toBeUndefined()
		expect(feedBaseFromAppUpdate(undefined)).toBeUndefined()
	})
})

describe('the built-in feed', () => {
	it('is the publish url of electron-builder.yml, the single source of the feed', () => {
		const config = readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8')
		const block = /^publish:\s*\n((?:[ \t]+.*\n?)+)/m.exec(config)?.[1] ?? ''
		const url = /^\s+url:\s*(\S+)\s*$/m.exec(block)?.[1]
		expect(BUILT_IN_FEED_BASE).toBe(url)
	})

	it('is used when app-update.yml holds only the cache folder name (0.8.51 to 0.8.54)', () => {
		const cacheOnly = 'updaterCacheDirName: namzu-updater\n'
		expect(feedBaseFromAppUpdate(cacheOnly)).toBeUndefined()
		expect(feedBaseFromAppUpdate(cacheOnly) ?? BUILT_IN_FEED_BASE).toBe(BUILT_IN_FEED_BASE)
	})
})
