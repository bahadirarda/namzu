// Builds a signed brand pack "DT Harness" as a .nzx, with the developer key that signs it, and prints the key.
// Run through tsx from the repository root: `node --import tsx packages/desktop/e2e/build-brand-fixture.ts <out>`.
// The key counts only with NAMZU_EXTENSION_DEV=1 and the printed NAMZU_EXTENSION_TEST_PUBLIC_KEY.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	buildBrandPackFiles,
	makeTestKey,
	sampleBrandManifest,
} from '../../cli/src/integrations/brand/__fixtures__/build-pack.js'
import { makeZip } from '../../cli/src/integrations/extensions/__fixtures__/package-builder.js'

const out = process.argv[2]
if (!out) throw new Error('usage: build-brand-fixture <folder>')
mkdirSync(out, { recursive: true })
const key = makeTestKey('dev-brand-e2e')
const zip = (files: Map<string, { bytes: Buffer }>) =>
	makeZip([...files].map(([name, f]) => ({ name, data: f.bytes })) as never)
// The customer pack: a name and a small logo, no wordmark image, so the name is drawn as text.
const dt = sampleBrandManifest(key) as { brand: Record<string, unknown> }
dt.brand.wordmark = undefined
dt.brand.wordmarkIsFull = undefined
dt.brand.accent = '#1a6dff' // an old pack's accent is read and ignored: no colour changes
writeFileSync(join(out, 'dt-harness.nzx'), zip(buildBrandPackFiles(key, dt)))
// A name too long for a narrow sidebar, to see it cut with its tooltip.
const long = sampleBrandManifest(key, { id: 'com.cogitave.brand.longname' }) as { brand: Record<string, unknown> }
long.brand.productName = 'Denizci Teknoloji Harness Platformu'
long.brand.shortName = 'Denizci Harness'
long.brand.agentName = 'Denizci Harness'
long.brand.wordmark = undefined
long.brand.wordmarkIsFull = undefined
long.brand.logo = undefined
writeFileSync(join(out, 'long-name.nzx'), zip(buildBrandPackFiles(key, long)))
process.stdout.write(`${JSON.stringify({ key: `${key.id}:${key.publicB64}` })}\n`)
