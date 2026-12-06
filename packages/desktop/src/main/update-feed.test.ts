import { describe, expect, it } from 'vitest'
import { archiveUrl, feedBaseFromAppUpdate, latestJsonUrl, parseLatestJson } from './update-feed.js'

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
