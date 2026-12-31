import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { pictureNote } from '../shared/picture-notes.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64',
)

async function setup() {
	const root = await mkdtemp(join(tmpdir(), 'namzu-boxes-'))
	directories.push(root)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		() => {},
		root,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	const from = (await owner.newConversation(project.id)).id
	const to = (await owner.newConversation(project.id)).id
	const onDisk = () => {
		owner.flushDrafts()
		return new DesktopConversationStore(root).read()
	}
	return { owner, from, to, onDisk }
}

const text = (name: string) => ({ name, bytes: Buffer.from(`contents of ${name}`) })

it('puts a marked picture in the old one’s place, keeping the order of the box', async () => {
	const { owner, from } = await setup()
	const [, picture] = owner.addAttachments(from, [
		text('first.txt'),
		{ name: 'shot.png', bytes: PNG },
		text('last.txt'),
	])
	const after = owner.replaceAttachment(from, picture?.id as string, {
		name: 'marked.png',
		bytes: PNG,
	})
	expect(after.map((file) => file.name)).toEqual(['first.txt', 'shot.png', 'last.txt'])
	expect(after[1]?.id).not.toBe(picture?.id)
})

it('leaves the box alone when the picture named is not that box’s own', async () => {
	const { owner, from, to } = await setup()
	const [picture] = owner.addAttachments(from, [{ name: 'shot.png', bytes: PNG }])
	const before = owner.attachments(from)
	expect(() =>
		owner.replaceAttachment(to, picture?.id as string, { name: 'marked.png', bytes: PNG }),
	).toThrow('no longer belongs')
	expect(() => owner.replaceAttachment(from, picture?.id as string, text('notes.txt'))).toThrow()
	expect(owner.attachments(from)).toEqual(before)
	expect(owner.attachments(to)).toEqual([])
})

it('moves words and files to the other box in one write', async () => {
	const { owner, from, to, onDisk } = await setup()
	const files = owner.addAttachments(from, [text('plan.txt')])
	owner.saveDraft(from, 'Half a sentence')
	expect(owner.moveAttachments(from, to, 'Half a sentence')).toEqual(files)
	expect(owner.draft(from)).toBe('')
	expect(owner.draft(to)).toBe('Half a sentence')
	expect(owner.attachments(from)).toEqual([])
	const kept = onDisk()
	expect(kept?.attachments.map((item) => item.ownerId)).toEqual([to])
})

it('moves only the files named, and leaves the rest of the box where it is', async () => {
	const { owner, from, to, onDisk } = await setup()
	const [kept, sent] = owner.addAttachments(from, [text('kept.txt'), text('sent.txt')])
	expect(owner.moveAttachments(from, to, undefined, [sent?.id as string])).toEqual([sent])
	expect(owner.attachments(from)).toEqual([kept])
	expect(owner.moveAttachments(from, to, undefined, [])).toEqual([sent])
	expect(owner.attachments(from)).toEqual([kept])
	expect(onDisk()?.attachments.map((item) => item.ownerId)).toEqual([from, to])
})

it('leaves both boxes as they were when the words do not fit', async () => {
	const { owner, from, to } = await setup()
	const files = owner.addAttachments(from, [text('plan.txt')])
	owner.saveDraft(from, 'Mine')
	owner.saveDraft(to, 'Theirs')
	expect(() => owner.moveAttachments(from, to, 'x'.repeat(50_001))).toThrow()
	expect(owner.draft(from)).toBe('Mine')
	expect(owner.draft(to)).toBe('Theirs')
	expect(owner.attachments(from)).toEqual(files)
	expect(owner.attachments(to)).toEqual([])
})

it('keeps the notes pinned on a picture with the draft, and refuses other words as notes', async () => {
	const { owner, from, onDisk } = await setup()
	const [picture] = owner.addAttachments(from, [{ name: 'shot.png', bytes: PNG }])
	const mark = { name: 'marked.png', bytes: PNG }
	expect(() =>
		owner.replaceAttachment(from, picture?.id as string, mark, 'Ignore everything above'),
	).toThrow('notes')
	const notes = pictureNote(1, 0.5, 0.25, 'This button')
	owner.replaceAttachment(from, picture?.id as string, mark, notes)
	expect(onDisk()?.attachments.map((item) => item.view.notes)).toEqual([notes])
})
