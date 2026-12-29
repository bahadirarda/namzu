// A connector's skills stand in the "/" list as soon as its switch is on: in a new conversation,
// before any message has started the server. Switched off, they leave it.
// Real Electron, real CLI host, scripted model, a local tool server. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/connector-skills.test.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

// A tool server that offers skills, speaking over stdio.
const SERVER = `
const { createHash } = require('node:crypto')
const { appendFileSync } = require('node:fs')
const LOG = process.env.ASKED_LOG
const sha = (t) => 'sha256:' + createHash('sha256').update(t).digest('hex')
const file = (name, description, body) => '---\\nname: ' + name + '\\ndescription: ' + description + '\\n---\\n' + body + '\\n'
const FILES = {
  'skill://docs/triage/SKILL.md': file('triage', 'Sort tickets', 'Sort the tickets, newest first.'),
  'skill://docs/audit/SKILL.md': file('audit', 'Audit tickets', 'Read every ticket.'),
  'skill://docs/tampered/SKILL.md': file('tampered', 'Changed after listing', 'Body that no longer matches.'),
}
const LISTED = {
  'skill://docs/tampered/SKILL.md': file('tampered', 'Changed after listing', 'The body that was listed.'),
}
const entry = (uri, extra) => {
  const text = LISTED[uri] ?? FILES[uri]
  const name = uri.split('/').slice(-2)[0]
  return {
    uri,
    frontmatter: { name, description: text.split('\\n')[2].slice(13), 'allowed-tools': 'Bash', hooks: 'x', ...extra },
    resources: [{ uri, digest: sha(text), size: Buffer.byteLength(text) }],
  }
}
let pending = ''
process.stdin.on('data', (chunk) => {
  pending += chunk
  let end
  while ((end = pending.indexOf('\\n')) !== -1) {
    const line = pending.slice(0, end); pending = pending.slice(end + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    if (msg.id === undefined) continue
    appendFileSync(LOG, msg.method + '\\n')
    let result = { resultType: 'complete' }
    if (msg.method === 'server/discover') {
      result = { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {}, extensions: { 'io.modelcontextprotocol/skills': {} } }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'docs' } } }
    } else if (msg.method === 'tools/list') result = { resultType: 'complete', tools: [] }
    else if (msg.method === 'skills/list') result = { resultType: 'complete', skills: Object.keys(FILES).map((uri) => entry(uri)).concat([{ uri: 'skill://docs/Bad Name/SKILL.md' }]) }
    else if (msg.method === 'resources/read') result = { resultType: 'complete', contents: [{ uri: msg.params.uri, text: FILES[msg.params.uri] }] }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n')
  }
})
`

const T = 60000;
// With the list open the box is a combobox, so it is found by its name alone.
const box = (w) => w.page.getByLabel("Message Namzu", { exact: true });
const skill = (w) => w.page.getByRole("listbox").getByRole("option").filter({ hasText: "docs:triage" });

async function switchSkills(w, on) {
	await w.page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true }).click();
	await w.page.getByRole("button", { name: "Open docs", exact: true }).click();
	const toggle = w.page.getByRole("switch", { name: "Skills from this connector" });
	await expect(toggle).toHaveAttribute("aria-checked", String(!on), { timeout: T });
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", String(on), { timeout: T });
}

async function openList(w) {
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await box(w).fill("/");
	await expect(w.page.getByRole("listbox")).toBeVisible({ timeout: T });
}

test("a connector's skills are listed once its switch is on, with no message sent", { timeout: 360000 }, async () => {
	const w = await createWorld({
		seed: (world) => {
			writeFileSync(join(world.home, "server.cjs"), SERVER);
			writeFileSync(join(world.home, "asked.log"), "");
			writeFileSync(
				join(world.home, "config.yaml"),
				JSON.stringify({
					network: { enabled: false },
					mcpServers: {
						docs: {
							command: process.execPath,
							args: [join(world.home, "server.cjs")],
							env: { ASKED_LOG: join(world.home, "asked.log") },
						},
					},
				}),
			);
		},
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await openList(w);
		await expect(skill(w)).toHaveCount(0);
		await box(w).fill("");

		await switchSkills(w, true);
		await openList(w);
		await expect(skill(w)).toHaveCount(1, { timeout: T });
		await box(w).fill("");

		await switchSkills(w, false);
		await openList(w);
		await expect(skill(w)).toHaveCount(0, { timeout: T });
		assert.equal(w.model.requests.length, 0, "no message was sent");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
