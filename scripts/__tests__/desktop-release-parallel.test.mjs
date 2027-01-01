import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const text = readFileSync(new URL('../../.github/workflows/desktop-release.yml', import.meta.url), 'utf8')
// yaml is a dependency of packages/desktop, not of the root.
const require = createRequire(new URL('../../packages/desktop/package.json', import.meta.url))
const { parse } = require('yaml')
const wf = parse(text)
const needs = (job) => [wf.jobs[job].needs ?? []].flat()
const stepNames = (job) => wf.jobs[job].steps.map((s) => s.name ?? s.uses ?? s.run)

test('the image, the swap helper and the staging run side by side, and the package job joins them', () => {
	for (const job of ['image', 'updater', 'stage']) assert.deepEqual(needs(job), [], `${job} waits for nothing`)
	assert.deepEqual(needs('package').sort(), ['image', 'stage', 'updater'])
	assert.ok(needs('install-smoke').includes('package'))
	assert.ok(needs('publish').includes('install-smoke'), 'nothing is published before both install smokes pass')
})

test('staging carries neither the image nor the helper; the package job places both', () => {
	const stage = JSON.stringify(wf.jobs.stage.steps)
	assert.doesNotMatch(stage, /pal-computer|--updater|namzu-updater/)
	const place = wf.jobs.package.steps.find((s) => /place-pal-manifest\.mjs/.test(s.run ?? ''))
	assert.ok(place, 'the package job places the manifest')
	assert.match(place.run, /check-pal-image\.mjs manifest/)
	assert.match(place.run, /namzu-updater\.exe/)
	const placeIndex = wf.jobs.package.steps.indexOf(place)
	const firstBuilder = wf.jobs.package.steps.findIndex((s) => /electron-builder\\cli\.js" --win dir/.test(s.run ?? ''))
	assert.ok(placeIndex < firstBuilder, 'both are placed before electron-builder packs the project')
	assert.match(text, /packages\/desktop\/scripts\/place-pal-manifest\.mjs\n/, 'the sparse checkout carries the script')
})

test('an unchanged image is reused from the feed and verified; a changed one is built, named, stamped and read back', () => {
	const steps = wf.jobs.image.steps
	const reuse = steps.find((s) => s.id === 'reuse')
	assert.match(reuse.run, /reuse-pal-image\.mjs --hash/)
	assert.match(reuse.if, /rebuild_image/)
	for (const name of ['Use Docker\'s classic image store', 'Build and save the base stage', 'Name the archive for the release']) {
		assert.equal(steps.find((s) => s.name === name).if, "steps.reuse.outputs.reused != 'true'", name)
	}
	assert.match(steps.find((s) => s.name === 'Name the archive for the release').run, /pal-image-inputs\.mjs stamp/)
	const check = steps.find((s) => /check-pal-image\.mjs archive/.test(s.run ?? ''))
	assert.equal(check.if, undefined, 'the archive is read back on both paths')
	assert.ok(steps.indexOf(check) > steps.indexOf(reuse))
	assert.ok(wf.on.workflow_dispatch.inputs.rebuild_image, 'a rebuild can be forced')
})

test('the checks that guard a release stay', () => {
	assert.match(text, /Version matches the input/)
	assert.deepEqual(wf.jobs['install-smoke'].strategy.matrix.account, ['plain', 'turkish'])
	assert.match(text, /prune-desktop-feed\.mjs/)
	assert.match(text, /--latest=false/)
	assert.match(text, /The layout feed names exactly this archive/)
	assert.match(text, /The feed file names exactly this installer/)
	assert.match(text, /The unpacked build carries the Pal computer image manifest only/)
	assert.match(text, /The staged project carries the document runtime/)
})

test('the slow downloads and builds are cached', () => {
	const cached = (job) => wf.jobs[job].steps.filter((s) => /^actions\/cache@/.test(s.uses ?? '')).map((s) => JSON.stringify(s.with))
	assert.ok(cached('stage').some((c) => /namzu-runtime-cache/.test(c)))
	assert.ok(cached('updater').some((c) => /target/.test(c) && /Cargo\.lock/.test(c)))
	assert.ok(cached('package').some((c) => /electron\\\\Cache/.test(c)))
	assert.ok(cached('package').some((c) => /cargo-target/.test(c) && /Cargo\.lock/.test(c)))
	assert.match(text, /NAMZU_RUNTIME_CACHE: \$\{\{ runner\.temp \}\}\/namzu-runtime-cache/)
})

test('the Mac jobs stand beside the Windows ones and never hold them back', () => {
	const mac = ['mac-package', 'mac-smoke', 'publish-mac']
	for (const job of ['image', 'updater', 'stage', 'package', 'install-smoke', 'publish'])
		assert.ok(!needs(job).some((waited) => mac.includes(waited)), `${job} waits for no Mac job`)
	assert.deepEqual(needs('mac-package'), [])
	assert.ok(needs('mac-smoke').includes('mac-package'))
	for (const job of ['publish', 'mac-package', 'mac-smoke'])
		assert.ok(needs('publish-mac').includes(job), `publish-mac waits for ${job}`)
	for (const job of ['mac-package', 'mac-smoke'])
		assert.deepEqual(wf.jobs[job].strategy.matrix.include.map((entry) => entry.arch), ['arm64', 'x64'])
})

test('only a signed Mac package is published, checked again before the upload', () => {
	assert.match(wf.jobs['publish-mac'].if, /needs\.mac-package\.outputs\.mode == 'signed'/)
	assert.match(wf.jobs['publish-mac'].if, /!inputs\.dry_run/)
	const steps = wf.jobs['publish-mac'].steps
	const verify = steps.findIndex((step) => /verify-mac-release\.mjs/.test(step.run ?? ''))
	const upload = steps.findIndex((step) => /gh release upload/.test(step.run ?? ''))
	assert.ok(verify >= 0 && verify < upload)
	assert.equal(steps[verify].env.GH_TOKEN, '')
	// The feed file is replaced after the zips it names.
	const run = steps.map((step) => step.run ?? '').join('\n')
	assert.ok(run.indexOf('--clobber "mac/Namzu-$VERSION-$arch.zip"') < run.indexOf('--clobber mac/latest-mac.yml'))
})

test('the certificate is only where main runs, and only beside what the lockfile pins', () => {
	const secret = /secrets\.(?!GITHUB_TOKEN\b)/
	for (const [name, job] of Object.entries(wf.jobs)) {
		if (secret.test(JSON.stringify(job)))
			assert.ok(['mac-package', 'publish-mac'].includes(name), `${name} reads no secret`)
	}
	// Any other branch names an environment without secrets, so its package is ad hoc.
	assert.equal(
		wf.jobs['mac-package'].environment,
		"${{ github.ref == 'refs/heads/main' && 'desktop-mac-release' || 'desktop-mac-trial' }}",
	)
	assert.equal(wf.jobs['publish-mac'].environment, 'desktop-mac-release')
	assert.match(wf.jobs['publish-mac'].if, /github\.ref == 'refs\/heads\/main'/)
	const runs = wf.jobs['mac-package'].steps.map((step) => step.run ?? '').join('\n')
	assert.doesNotMatch(runs, /npm install (?!--frozen-lockfile)|npx /)
})

test('the versioned release tells which disk image is for which Mac, after both are there', () => {
	const steps = wf.jobs['publish-mac'].steps
	const at = (pattern) => steps.findIndex((step) => pattern.test(step.run ?? ''))
	const write = at(/mac-release-notes\.mjs/)
	assert.ok(at(/mac\/Namzu-\$VERSION-arm64\.dmg/) < write)
	assert.equal(steps[write].env.GH_TOKEN, '')
	assert.ok(at(/--json body/) < write && write < at(/gh release edit "desktop-v\$VERSION"/))
})
