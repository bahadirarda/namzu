// Builds the files the "add from a file" flow picks: a signed extension (two versions of one id), a signed
// brand pack, a file signed by a key nobody trusts, and a file that is not a package at all. One developer key
// signs the good ones and is printed; it counts only with NAMZU_EXTENSION_DEV=1 and the printed
// NAMZU_EXTENSION_TEST_PUBLIC_KEY.
// Run through tsx from the repository root: `node --import tsx packages/desktop/e2e/build-add-from-file-fixture.ts <out>`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	buildBrandPackFiles,
	makeTestKey,
	sampleBrandManifest,
} from '../../cli/src/integrations/brand/__fixtures__/build-pack.js'
import {
	buildPackage,
	makeKey,
	makeZip,
	sampleManifest,
} from '../../cli/src/integrations/extensions/__fixtures__/package-builder.js'

const out = process.argv[2]
if (!out) throw new Error('usage: build-add-from-file-fixture <folder>')
mkdirSync(out, { recursive: true })
const publisher = makeKey('dev-add-e2e')
const stranger = makeKey('dev-stranger')
const license = makeKey('lic-add-e2e')
const extension = (key: typeof publisher, version: string, name: string) =>
	buildPackage({
		manifest: sampleManifest(
			((m: { id: string; name: Record<string, string> }) => {
				m.id = 'com.example.added-recorder'
				m.name = { en: name, tr: name }
			}) as never,
			{ version, keyId: key.id },
		),
		publisherKey: key,
		licenseKey: license,
	})
writeFileSync(join(out, 'added-recorder.nzx'), extension(publisher, '1.0.0', 'Added Recorder'))
writeFileSync(join(out, 'added-recorder-older.nzx'), extension(publisher, '0.9.0', 'Added Recorder'))
writeFileSync(join(out, 'stranger.nzx'), extension(stranger, '1.0.0', 'Added Recorder'))
writeFileSync(join(out, 'damaged.nzx'), Buffer.from('this is not a package file at all'))
const brandKey = { ...makeTestKey(publisher.id), ...publisher }
const brand = sampleBrandManifest(brandKey, { id: 'com.cogitave.brand.fileco' }) as {
	tenant: string
	brand: Record<string, unknown>
}
brand.tenant = 'File Co'
brand.brand.productName = 'File Co Assistant'
brand.brand.shortName = 'File Co'
brand.brand.agentName = 'File Co Assistant'
brand.brand.wordmark = undefined
brand.brand.wordmarkIsFull = undefined
const files = buildBrandPackFiles(brandKey, brand)
writeFileSync(
	join(out, 'file-co.nzx'),
	makeZip([...files].map(([name, f]) => ({ name, data: f.bytes })) as never),
)
process.stdout.write(`${JSON.stringify({ key: `${publisher.id}:${publisher.publicB64}` })}\n`)
