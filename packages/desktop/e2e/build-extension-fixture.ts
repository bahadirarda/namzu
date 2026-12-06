// Builds two signed extension packages for the Plugins flows and prints the public key to trust.
// Run through tsx from the repository root: `node --import tsx e2e/build-extension-fixture.ts <out>`.
// The key is a developer key: it counts only with NAMZU_EXTENSION_DEV=1 and the printed
// NAMZU_EXTENSION_TEST_PUBLIC_KEY, which only the flow sets.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	buildPackage,
	makeKey,
	sampleManifest,
} from '../../cli/src/integrations/extensions/__fixtures__/package-builder.js'

const out = process.argv[2]
if (!out) throw new Error('usage: build-extension-fixture <folder>')
mkdirSync(out, { recursive: true })
const publisher = makeKey('dev-e2e')
const license = makeKey('lic-e2e')
const build = (id: string, name: string) =>
	buildPackage({
		manifest: sampleManifest(
			((m: { id: string; name: Record<string, string> }) => {
				m.id = id
				m.name = { en: name, tr: name }
			}) as never,
			{ version: '1.0.0', keyId: publisher.id },
		),
		publisherKey: publisher,
		licenseKey: license,
	})
writeFileSync(join(out, 'carried.nzx'), build('com.example.carried-recorder', 'Carried Recorder'))
writeFileSync(join(out, 'filed.nzx'), build('com.example.filed-recorder', 'Filed Recorder'))
process.stdout.write(`${JSON.stringify({ key: `${publisher.id}:${publisher.publicB64}` })}\n`)
