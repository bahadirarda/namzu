import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fstatSync, openSync, readSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { ImageAttachment } from '@namzu/sdk'
import { MAX_ATTACHMENT_BYTES } from '../shared/attachment-limits.js'
import { NO_PROJECT_DRAFT } from '../shared/no-project.js'
import { isPageContext } from '../shared/page-context.js'
import { arePictureNotes } from '../shared/picture-notes.js'
import type { AttachmentView, ConversationView, DraftSettings } from '../shared/protocol.js'
import { isReviewModeId } from '../shared/review-modes.js'
import {
	type SidebarFilter,
	type SidebarSectionId,
	type SidebarView,
	collapsedSectionsFrom,
	sidebarFilterFrom,
	sidebarViewAtDefaults,
	sidebarViewFrom,
} from '../shared/sidebar-sections.js'
import { type AdmittedAttachment, admitAttachment, validateAttachmentBatch } from './attachments.js'
import { DamagedFileError } from './damaged-files.js'
import { projectDraftOwner } from './project-draft-owner.js'
import { type FileSave, type FileStep, WriteQueue, atomicWrite } from './write-queue.js'

export interface SavedDesktopConversation {
	view: ConversationView
	runtimeSessionId: string
	hasPrompted: boolean
	draft: string
	draftSettings?: DraftSettings
	providerSelection?: { provider: string; model?: string }
}
export interface SavedDesktopProjectDraft {
	ownerId: string
	draft: string
	draftSettings?: DraftSettings
}
export interface SavedDesktopAttachment extends AdmittedAttachment {
	ownerId: string
	draft: true
}
export interface SavedArchivedDraft {
	sessionId: string
	projectId: string
	draft: string
	draftSettings?: DraftSettings
}
export interface DesktopConversationSnapshot {
	version: 1
	projects: { id: string; path: string }[]
	conversations: SavedDesktopConversation[]
	projectDrafts: SavedDesktopProjectDraft[]
	archivedDrafts?: SavedArchivedDraft[]
	conversationTitles?: Record<string, string>
	attachments: SavedDesktopAttachment[]
	/** The model last picked per engine, so a new conversation continues from it. */
	lastModels?: Record<string, SavedLastModel>
	/** Pals the person has messaged and not opened since; the sidebar's "New message" marker. */
	unreadPals?: string[]
	/** Sidebar sections the person folded away; absent means every section is open. */
	collapsedSections?: SidebarSectionId[]
	sidebarFilter?: SidebarFilter
	/** Group and sort choices; absent means the defaults. */
	sidebarView?: SidebarView
}
export interface SavedLastModel {
	provider: string
	model: string
	label?: string
	/** The reasoning effort last chosen with this model; a new conversation starts with it. */
	effort?: string
}

const MAX_FILE_BYTES = 48 * 1024 * 1024
const MAX_SAVED_ATTACHMENT_BYTES = 24 * 1024 * 1024
const MAX_DRAFT_CHARACTERS = 1_000_000
/** The longest saved next-message suggestion; the engine keeps them well under this. */
const PROMPT_SUGGESTION_MAX = 400
const METADATA_FILE = 'desktop-conversations.json'
/**
 * What an older Namzu would refuse the whole metadata file over. It does not know this file and
 * leaves it as it is. It reads at most 256 projects, so a longer list is split: it sees the newest
 * ones, and the others are here with their chats. It knows no message box without a project, so that
 * box's words are here. Their attached files are split off too, into a file this one names: an older
 * Namzu refuses a file whose owner it was not given.
 */
const MORE_FILE = 'desktop-conversations-more.json'
/** 2 when it names attached files of its own: an earlier build then leaves it as it is, not reading them. */
const MORE_VERSION = 2
/** What an older Namzu reads at most, and what is put in its file, leaving it room to add chats. */
const OLDER_MAX_PROJECTS = 256
const MAIN_PROJECTS = 200
const MAX_PROJECTS = 16_384
const ATTACHMENT_FILE = /^desktop-draft-attachments\.[a-f0-9]{64}\.json$/
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
/** The newest metadata and attachment formats this build writes. A larger number is a newer Namzu's. */
const NEWEST_VERSION = 3
const NEWEST_ATTACHMENT_VERSION = 1
const TOP_KEYS = [
	'version',
	'projects',
	'conversations',
	'projectDrafts',
	'archivedDrafts',
	'conversationTitles',
	'lastModels',
	'unreadPals',
	'collapsedSections',
	'sidebarFilter',
	'sidebarView',
] as const
const PROJECT_KEYS = ['id', 'path'] as const
const CONVERSATION_KEYS = [
	'view',
	'runtimeSessionId',
	'hasPrompted',
	'draft',
	'draftSettings',
	'providerSelection',
] as const
const VIEW_KEYS = [
	'id',
	'projectId',
	'title',
	'updatedAt',
	'palId',
	'harness',
	'palGreeting',
	'pinned',
	'closedWhileRunning',
	'overview',
	'greeted',
	'replied',
	'promptSuggestion',
] as const
const DRAFT_KEYS = ['ownerId', 'draft', 'draftSettings'] as const
const ARCHIVED_KEYS = ['sessionId', 'projectId', 'draft', 'draftSettings'] as const
const ATTACHMENT_KEYS = ['ownerId', 'view', 'draft', 'image', 'text'] as const

/** What a read could not bring back as it was, for the one notice the person gets. */
export interface SavedStateProblem {
	/**
	 * `partial`: the rest was read and the original kept. `damaged`: nothing could be read and the
	 * file was set aside. The other three leave the file as it is, and nothing is written over it:
	 * `newer` was written by a newer Namzu, `unreadable` could not be opened, and `uncopied` is
	 * damaged but no copy of it could be kept.
	 */
	kind: 'partial' | 'damaged' | 'newer' | 'unreadable' | 'uncopied'
	/** Saved chats, unsent drafts, attached files (`all` when none could be listed) and the rest. */
	lost: {
		chats: number
		drafts: number
		files: number | 'all'
		other: number
		/** Chats of which no number can be told: a whole file of them did not read. */
		uncounted?: true
	}
}
const nothingLost = (): SavedStateProblem['lost'] => ({ chats: 0, drafts: 0, files: 0, other: 0 })

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
	if (
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value) ||
		(Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
		Object.keys(value).some((key) => !keys.includes(key))
	)
		throw new Error('Invalid saved desktop conversation data.')
	return value as Record<string, unknown>
}
function string(value: unknown, maximum: number, nonempty = true): string {
	if (typeof value !== 'string' || value.length > maximum || (nonempty && !value.trim()))
		throw new Error('Invalid saved desktop conversation string.')
	return value
}
function preset(value: unknown): 'default' {
	if (value !== 'default') throw new Error('Invalid saved model preset.')
	return value
}
function id(value: unknown): string {
	const result = string(value, 1024)
	if (
		Array.from(result).some(
			(character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
		)
	)
		throw new Error('Invalid saved desktop identity.')
	return result
}
function array(value: unknown, maximum: number): unknown[] {
	if (!Array.isArray(value) || value.length > maximum)
		throw new Error('Invalid saved desktop conversation list.')
	return value
}
function settings(input: unknown): DraftSettings {
	const value = record(input, ['choice', 'options', 'autoRouting', 'modelPending'])
	const result: DraftSettings = {}
	if (value.modelPending !== undefined) {
		if (value.modelPending !== true) throw new Error('Invalid saved pending model choice.')
		result.modelPending = true
	}
	if (value.autoRouting !== undefined) {
		if (typeof value.autoRouting !== 'boolean') throw new Error('Invalid saved Auto choice.')
		result.autoRouting = value.autoRouting
	}
	if (value.choice !== undefined) {
		const choice = record(value.choice, ['provider', 'model', 'label', 'preset'])
		result.choice = {
			provider: string(choice.provider, 400),
			model: string(choice.model, 400),
			...(choice.label === undefined ? {} : { label: string(choice.label, 400, false) }),
			...(choice.preset === undefined ? {} : { preset: preset(choice.preset) }),
		}
	}
	if (value.options !== undefined) {
		const options = record(value.options, ['effort', 'permissionMode', 'hypermode', 'speed'])
		if (options.effort !== undefined && !EFFORTS.includes(string(options.effort, 20)))
			throw new Error('Invalid saved reasoning effort.')
		if (options.permissionMode !== undefined && !isReviewModeId(string(options.permissionMode, 20)))
			throw new Error('Invalid saved permission mode.')
		if (options.hypermode !== undefined && typeof options.hypermode !== 'boolean')
			throw new Error('Invalid saved hypermode choice.')
		const { speed } = options
		if (speed !== undefined && speed !== 'fast' && speed !== 'ultrafast')
			throw new Error('Invalid saved speed choice.')
		result.options = {
			...(speed !== undefined ? { speed } : {}),
			...(options.hypermode === undefined ? {} : { hypermode: options.hypermode }),
			...(options.effort === undefined
				? {}
				: {
						effort: options.effort as NonNullable<DraftSettings['options']>['effort'],
					}),
			...(options.permissionMode === undefined
				? {}
				: {
						permissionMode: options.permissionMode as NonNullable<
							DraftSettings['options']
						>['permissionMode'],
					}),
		}
	}
	return result
}
function conversation(input: unknown): SavedDesktopConversation {
	const value = record(input, CONVERSATION_KEYS)
	const view = record(value.view, VIEW_KEYS)
	const greeting =
		view.palGreeting === undefined ? undefined : record(view.palGreeting, ['id', 'text'])
	if (greeting && view.palId === undefined) throw new Error('A greeting must belong to a Pal.')
	const updatedAt = string(view.updatedAt, 100)
	if (!Number.isFinite(Date.parse(updatedAt))) throw new Error('Invalid saved conversation date.')
	if (
		view.harness !== undefined &&
		!['namzu', 'codex-cli', 'claude-code'].includes(string(view.harness, 30))
	)
		throw new Error('Invalid saved conversation harness.')
	if (view.pinned !== undefined && (view.pinned !== true || view.palId !== undefined))
		throw new Error('Invalid saved conversation pin.')
	if (typeof value.hasPrompted !== 'boolean') throw new Error('Invalid saved conversation state.')
	const result: SavedDesktopConversation = {
		view: {
			id: id(view.id),
			projectId: id(view.projectId),
			title: string(view.title, 4000, false),
			updatedAt,
			...(view.palId === undefined ? {} : { palId: id(view.palId) }),
			...(greeting
				? { palGreeting: { id: id(greeting.id), text: string(greeting.text, 4000) } }
				: {}),
			...(view.harness === undefined
				? {}
				: { harness: view.harness as ConversationView['harness'] }),
			...(view.pinned === true ? { pinned: true as const } : {}),
			...(view.closedWhileRunning === true ? { closedWhileRunning: true as const } : {}),
			...(view.overview === true && view.palId === undefined ? { overview: true as const } : {}),
			...(view.greeted === true && view.overview === true && view.palId === undefined
				? { greeted: true as const }
				: {}),
			...(view.replied === true ? { replied: true as const } : {}),
			...(view.promptSuggestion === undefined
				? {}
				: { promptSuggestion: string(view.promptSuggestion, PROMPT_SUGGESTION_MAX) }),
		},
		runtimeSessionId: id(value.runtimeSessionId),
		hasPrompted: value.hasPrompted,
		draft: string(value.draft, 50_000, false),
		...(value.draftSettings === undefined ? {} : { draftSettings: settings(value.draftSettings) }),
	}
	if (result.view.id.startsWith('project:')) throw new Error('Invalid saved conversation identity.')
	if (value.providerSelection !== undefined) {
		const selection = record(value.providerSelection, ['provider', 'model'])
		result.providerSelection = {
			provider: string(selection.provider, 400),
			...(selection.model === undefined ? {} : { model: string(selection.model, 400) }),
		}
	}
	return result
}
function effort(input: unknown): string {
	const value = string(input, 20)
	if (!EFFORTS.includes(value)) throw new Error('Invalid saved reasoning effort.')
	return value
}
function lastModels(input: unknown): Record<string, SavedLastModel> {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new Error('Invalid saved last models.')
	const entries = Object.entries(input)
	if (entries.length > 32) throw new Error('Invalid saved last models.')
	return Object.fromEntries(
		entries.map(([engine, value]) => {
			const item = record(value, ['provider', 'model', 'label', 'effort'])
			return [
				string(engine, 64),
				{
					provider: string(item.provider, 400),
					model: string(item.model, 400),
					...(item.label === undefined ? {} : { label: string(item.label, 400, false) }),
					...(item.effort === undefined ? {} : { effort: effort(item.effort) }),
				},
			]
		}),
	)
}
function unreadPals(input: unknown): string[] {
	const ids = array(input, 1024).map(id)
	if (new Set(ids).size !== ids.length) throw new Error('Duplicate saved unread Pal.')
	return ids
}
function archivedDraft(input: unknown): SavedArchivedDraft {
	const item = record(input, ARCHIVED_KEYS)
	return {
		sessionId: id(item.sessionId),
		projectId: id(item.projectId),
		draft: string(item.draft, 50_000, false),
		...(item.draftSettings === undefined ? {} : { draftSettings: settings(item.draftSettings) }),
	}
}
function archivedDrafts(
	input: unknown,
	projectIds: ReadonlySet<string>,
	activeIds: ReadonlySet<string>,
): SavedArchivedDraft[] {
	if (!Array.isArray(input) || input.length > 16_384) return []
	const drafts = new Map<string, SavedArchivedDraft>()
	for (const entry of input) {
		try {
			const item = archivedDraft(entry)
			if (
				item.sessionId.startsWith('project:') ||
				activeIds.has(item.sessionId) ||
				!projectIds.has(item.projectId)
			)
				continue
			drafts.set(item.sessionId, item)
		} catch {
			// An unrecognized archived draft does not prevent active drafts from loading.
		}
	}
	return [...drafts.values()]
}
function conversationTitles(input: unknown): Record<string, string> {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return {}
	const titles = new Map<string, string>()
	for (const [key, value] of Object.entries(input).slice(0, 16_384)) {
		try {
			if (typeof value === 'string' && value.trim()) titles.set(id(key), string(value, 200))
		} catch {
			// A malformed title must not prevent the rest of the conversation state from loading.
		}
	}
	return Object.fromEntries(titles)
}
function project(input: unknown): { id: string; path: string } {
	const item = record(input, PROJECT_KEYS)
	const path = string(item.path, 8192)
	if (path.includes('\u0000')) throw new Error('Invalid saved project path.')
	return { id: id(item.id), path }
}
function projectDraft(input: unknown, projectIds: ReadonlySet<string>): SavedDesktopProjectDraft {
	const item = record(input, DRAFT_KEYS)
	const ownerId = id(item.ownerId)
	const owner = projectDraftOwner(ownerId)
	if (!owner || (owner.projectId !== NO_PROJECT_DRAFT && !projectIds.has(owner.projectId)))
		throw new Error('Unknown saved project draft owner.')
	return {
		ownerId,
		draft: string(item.draft, 50_000, false),
		...(item.draftSettings === undefined ? {} : { draftSettings: settings(item.draftSettings) }),
	}
}
function metadata(input: unknown): Omit<DesktopConversationSnapshot, 'attachments'> {
	const value = record(input, [...TOP_KEYS, 'attachments'])
	if (value.version !== 1) throw new Error('Unsupported saved desktop conversation version.')
	const projects = array(value.projects, MAX_PROJECTS).map(project)
	const projectIds = new Set(projects.map((item) => item.id))
	if (
		projectIds.size !== projects.length ||
		new Set(projects.map((item) => item.path)).size !== projects.length
	)
		throw new Error('Duplicate saved project.')
	const conversations = array(value.conversations, 16_384).map(conversation)
	if (new Set(conversations.map((item) => item.view.id)).size !== conversations.length)
		throw new Error('Duplicate saved conversation.')
	for (const item of conversations)
		if (!projectIds.has(item.view.projectId)) throw new Error('Unknown saved conversation project.')
	const projectDrafts = array(value.projectDrafts, 32_768).map((item) =>
		projectDraft(item, projectIds),
	)
	if (new Set(projectDrafts.map((item) => item.ownerId)).size !== projectDrafts.length)
		throw new Error('Duplicate saved project draft.')
	if (
		[...conversations, ...projectDrafts].reduce((sum, item) => sum + item.draft.length, 0) >
		MAX_DRAFT_CHARACTERS
	)
		throw new Error('Saved desktop drafts are too large.')
	const archived = archivedDrafts(
		value.archivedDrafts,
		projectIds,
		new Set(conversations.map((item) => item.view.id)),
	)
	const collapsed = collapsedSectionsFrom(value.collapsedSections)
	const filter = sidebarFilterFrom(value.sidebarFilter)
	const view = sidebarViewFrom(value.sidebarView)
	const titles = conversationTitles(value.conversationTitles)
	return {
		version: 1,
		projects,
		conversations,
		projectDrafts,
		...(archived.length ? { archivedDrafts: archived } : {}),
		...(Object.keys(titles).length ? { conversationTitles: titles } : {}),
		...(value.lastModels === undefined ? {} : { lastModels: lastModels(value.lastModels) }),
		...(value.unreadPals === undefined ? {} : { unreadPals: unreadPals(value.unreadPals) }),
		...(filter === 'all' ? {} : { sidebarFilter: filter }),
		...(sidebarViewAtDefaults(view) ? {} : { sidebarView: view }),
		...(collapsed.length ? { collapsedSections: collapsed } : {}),
	}
}
/** Checks an attachment read from disk against its own bytes; throws when they disagree. */
export function parseSavedAttachment(input: unknown): SavedDesktopAttachment {
	return attachment(input)
}
function attachment(input: unknown): SavedDesktopAttachment {
	const value = record(input, ATTACHMENT_KEYS)
	const view = record(value.view, [
		'id',
		'name',
		'kind',
		'size',
		'mediaType',
		'preview',
		'notes',
		'context',
	])
	if (value.draft !== true || (view.kind !== 'image' && view.kind !== 'text'))
		throw new Error('Invalid saved draft attachment.')
	if (
		!Number.isSafeInteger(view.size) ||
		(view.size as number) < 1 ||
		(view.size as number) > MAX_ATTACHMENT_BYTES
	)
		throw new Error('Invalid saved attachment size.')
	let bytes: Buffer
	if (view.kind === 'image') {
		if (value.text !== undefined) throw new Error('Invalid saved image attachment.')
		const image = record(value.image, ['type', 'data', 'mediaType'])
		if (image.type !== undefined && image.type !== 'image')
			throw new Error('Invalid saved image type.')
		const data = string(image.data, 4 * 1024 * 1024)
		bytes = Buffer.from(data, 'base64')
		if (bytes.toString('base64') !== data || image.mediaType !== view.mediaType)
			throw new Error('Invalid saved attachment encoding.')
	} else {
		if (value.image !== undefined || view.preview !== undefined)
			throw new Error('Invalid saved text attachment.')
		bytes = Buffer.from(string(value.text, 128 * 1024, false), 'utf8')
		// TextDecoder removes an initial UTF-8 BOM at admission; retain the original byte count.
		if (view.size === bytes.length + 3) bytes = Buffer.concat([Buffer.from([239, 187, 191]), bytes])
	}
	const admitted = admitAttachment({ name: string(view.name, 180), bytes })
	if (
		admitted.view.name !== view.name ||
		admitted.view.kind !== view.kind ||
		admitted.view.size !== view.size ||
		admitted.view.mediaType !== view.mediaType ||
		(view.preview !== undefined && admitted.view.preview !== view.preview) ||
		(view.kind === 'text' && admitted.text !== value.text)
	)
		throw new Error('Saved attachment does not match its content.')
	if (
		view.notes !== undefined &&
		(view.kind !== 'image' || typeof view.notes !== 'string' || !arePictureNotes(view.notes))
	)
		throw new Error('Invalid saved picture notes.')
	if (view.context !== undefined && (view.kind !== 'image' || !isPageContext(view.context)))
		throw new Error('Invalid saved picture context.')
	return {
		...admitted,
		ownerId: id(value.ownerId),
		draft: true,
		view: {
			...admitted.view,
			id: id(view.id),
			...(typeof view.notes === 'string' && { notes: view.notes }),
			...(typeof view.context === 'string' && { context: view.context }),
		},
	}
}
function validateOwners(snapshot: DesktopConversationSnapshot): void {
	const sessions = new Set([
		...snapshot.conversations.map((item) => item.view.id),
		...(snapshot.archivedDrafts ?? []).map((item) => item.sessionId),
	])
	const projects = new Set([...snapshot.projects.map((item) => item.id), NO_PROJECT_DRAFT])
	const ids = new Set<string>()
	const batches = new Map<string, SavedDesktopAttachment[]>()
	let bytes = 0
	for (const file of snapshot.attachments) {
		const owner = projectDraftOwner(file.ownerId)
		if (owner ? !projects.has(owner.projectId) : !sessions.has(file.ownerId))
			throw new Error('Unknown saved attachment owner.')
		if (ids.has(file.view.id)) throw new Error('Duplicate saved attachment.')
		ids.add(file.view.id)
		bytes += file.view.size
		if (bytes > MAX_SAVED_ATTACHMENT_BYTES) throw new Error('Saved attachments are too large.')
		const batch = batches.get(file.ownerId) ?? []
		batch.push(file)
		batches.set(file.ownerId, batch)
	}
	for (const batch of batches.values()) validateAttachmentBatch(batch)
}
function parsed(input: unknown): DesktopConversationSnapshot {
	const value = record(input, [...TOP_KEYS, 'attachments'])
	const result = {
		...metadata(value),
		attachments: array(value.attachments, 131_072).map(attachment),
	}
	validateOwners(result)
	return result
}
/** Strictly validates durable drafts, never queued prompts, approval state or runtime authority. */
export function parseDesktopConversationSnapshot(
	input: unknown,
): DesktopConversationSnapshot | null {
	try {
		return parsed(input)
	} catch {
		return null
	}
}

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}
/** A record without the keys this build does not know; each one left out is counted. */
function known(
	input: unknown,
	keys: readonly string[],
	lost: SavedStateProblem['lost'],
): Record<string, unknown> | undefined {
	const value = object(input)
	if (!value) return undefined
	const entries = Object.entries(value)
	const kept = entries.filter(([key]) => keys.includes(key))
	lost.other += entries.length - kept.length
	return Object.fromEntries(kept)
}
/** The records of a saved list, or none when it is not a list. */
function listed(value: unknown, lost: SavedStateProblem['lost']): unknown[] {
	if (value === undefined) return []
	if (Array.isArray(value)) return value
	lost.other += 1
	return []
}
/** Reads one record; model settings that no longer read cost only themselves. */
function salvaged<T>(
	entry: Record<string, unknown> | undefined,
	read: (input: unknown) => T,
	lost: SavedStateProblem['lost'],
): T | undefined {
	if (!entry) return undefined
	try {
		return read(entry)
	} catch {
		// Left out, not set to undefined: a record refuses a key its kind does not have. One setting
		// at a time, so the other one stays.
		const { draftSettings, providerSelection, ...text } = entry
		const without = [
			...(draftSettings !== undefined && providerSelection !== undefined
				? [
						{ ...text, providerSelection },
						{ ...text, draftSettings },
					]
				: []),
			text,
		]
		for (const candidate of without)
			try {
				const result = read(candidate)
				lost.other += 1
				return result
			} catch {}
		return undefined
	}
}
/**
 * Reads the metadata one record at a time and leaves out only what does not read, so one bad
 * record never costs the others. What comes back passes the same checks a write makes.
 */
function readable(
	saved: Record<string, unknown>,
	lost: SavedStateProblem['lost'],
): Omit<DesktopConversationSnapshot, 'attachments'> {
	const value = known(saved, [...TOP_KEYS, 'attachmentFile'], lost) as Record<string, unknown>
	const projects = new Map<string, { id: string; path: string }>()
	const paths = new Set<string>()
	for (const input of listed(value.projects, lost).slice(0, MAX_PROJECTS)) {
		const item = salvaged(known(input, PROJECT_KEYS, lost), project, lost)
		if (!item || projects.has(item.id) || paths.has(item.path)) {
			lost.other += 1
			continue
		}
		projects.set(item.id, item)
		paths.add(item.path)
	}
	const projectIds: ReadonlySet<string> = new Set(projects.keys())
	let room = MAX_DRAFT_CHARACTERS
	/** Keeps a chat whose words no longer fit under the total, without them. */
	const fitting = <T extends { draft: string }>(item: T): T => {
		if (item.draft.length <= room) {
			room -= item.draft.length
			return item
		}
		lost.drafts += 1
		return { ...item, draft: '' }
	}
	const conversations = new Map<string, SavedDesktopConversation>()
	for (const input of listed(value.conversations, lost)) {
		const entry = known(input, CONVERSATION_KEYS, lost)
		if (entry) entry.view = known(entry.view, VIEW_KEYS, lost)
		const item = salvaged(entry, conversation, lost)
		if (
			!item ||
			!projectIds.has(item.view.projectId) ||
			conversations.has(item.view.id) ||
			conversations.size >= 16_384
		) {
			lost.chats += 1
			continue
		}
		conversations.set(item.view.id, fitting(item))
	}
	const projectDrafts = new Map<string, SavedDesktopProjectDraft>()
	for (const input of listed(value.projectDrafts, lost)) {
		const item = salvaged(
			known(input, DRAFT_KEYS, lost),
			(entry) => projectDraft(entry, projectIds),
			lost,
		)
		if (!item || projectDrafts.has(item.ownerId) || projectDrafts.size >= 32_768) {
			lost.drafts += 1
			continue
		}
		projectDrafts.set(item.ownerId, fitting(item))
	}
	const version = value.version as number
	const archived: SavedArchivedDraft[] = []
	for (const input of version === 1 ? [] : listed(value.archivedDrafts, lost)) {
		const item = salvaged(known(input, ARCHIVED_KEYS, lost), archivedDraft, lost)
		if (item) archived.push(item)
		else lost.drafts += 1
	}
	const models: [string, SavedLastModel][] = []
	if (value.lastModels !== undefined) {
		const entries = object(value.lastModels)
		if (!entries) lost.other += 1
		for (const [engine, item] of Object.entries(entries ?? {}).slice(0, 32))
			try {
				models.push(...Object.entries(lastModels({ [engine]: item })))
			} catch {
				lost.other += 1
			}
	}
	const unread = new Set<string>()
	for (const input of listed(value.unreadPals, lost).slice(0, 1024))
		try {
			unread.add(id(input))
		} catch {
			lost.other += 1
		}
	return metadata({
		version: 1,
		projects: [...projects.values()],
		conversations: [...conversations.values()],
		projectDrafts: [...projectDrafts.values()],
		...(models.length ? { lastModels: Object.fromEntries(models) } : {}),
		...(unread.size ? { unreadPals: [...unread] } : {}),
		collapsedSections: value.collapsedSections,
		sidebarFilter: value.sidebarFilter,
		sidebarView: value.sidebarView,
		archivedDrafts: version === 1 ? undefined : archived,
		conversationTitles: version === 3 ? value.conversationTitles : undefined,
	})
}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const field = (value: unknown, key: string): unknown => object(value)?.[key]

/**
 * A folder an older Namzu opened again has a new id in its file. The ids the second file still uses,
 * each with the one that replaced it.
 */
function movedProjects(
	main: Record<string, unknown>,
	more: Record<string, unknown>,
): ReadonlyMap<unknown, unknown> {
	const byPath = new Map(
		list(main.projects).map((item) => [field(item, 'path'), field(item, 'id')]),
	)
	const moved = new Map<unknown, unknown>()
	for (const item of list(more.projects)) {
		const id = byPath.get(field(item, 'path'))
		if (id !== undefined && id !== field(item, 'id')) moved.set(field(item, 'id'), id)
	}
	return moved
}

/** A message box or attached file of a project's blank box, under the id its folder has now. */
function renamedOwner(item: unknown, moved: ReadonlyMap<unknown, unknown>): unknown {
	const owner = field(item, 'ownerId')
	if (typeof owner !== 'string' || !owner.startsWith('project:')) return item
	const rest = owner.slice('project:'.length)
	const at = rest.indexOf(':workspace:')
	const next = moved.get(at < 0 ? rest : rest.slice(0, at))
	if (typeof next !== 'string') return item
	return { ...object(item), ownerId: `project:${next}${at < 0 ? '' : rest.slice(at)}` }
}

/** The item under the project id its folder has now. */
function renamedProject(item: unknown, moved: ReadonlyMap<unknown, unknown>): unknown {
	const next = moved.get(field(item, 'projectId'))
	return next === undefined ? item : { ...object(item), projectId: next }
}

/** The two files' lists as one. What both hold is taken from the metadata file, which is newer. */
function together(
	main: Record<string, unknown>,
	more: Record<string, unknown>,
	moved: ReadonlyMap<unknown, unknown>,
	lost: SavedStateProblem['lost'],
): Record<string, unknown> {
	const merged = (key: string, identity: (item: unknown) => unknown, added: unknown[]) => {
		const own = list(main[key])
		const held = new Set(own.map(identity))
		return [...own, ...added.filter((item) => !held.has(identity(item)))]
	}
	const conversations = list(more.conversations).map((item) => {
		const view = field(item, 'view')
		const next = renamedProject(view, moved)
		return next === view ? item : { ...object(item), view: next }
	})
	const archivedDrafts = merged(
		'archivedDrafts',
		(item) => field(item, 'sessionId'),
		list(more.archivedDrafts).map((item) => renamedProject(item, moved)),
	)
	const projectDrafts = list(more.projectDrafts).map((item) => renamedOwner(item, moved))
	// Two sets of words for one box: the newer stays, and the originals are kept aside.
	const newer = new Map(
		list(main.projectDrafts).map((item) => [field(item, 'ownerId'), field(item, 'draft')]),
	)
	lost.drafts += projectDrafts.filter((item) => {
		const own = newer.get(field(item, 'ownerId'))
		return own !== undefined && !!field(item, 'draft') && field(item, 'draft') !== own
	}).length
	const version = typeof main.version === 'number' ? main.version : 1
	return {
		...main,
		version: archivedDrafts.length ? Math.max(version, 2) : version,
		projects: merged(
			'projects',
			(item) => field(item, 'id'),
			list(more.projects).filter((item) => !moved.has(field(item, 'id'))),
		),
		conversations: merged(
			'conversations',
			(item) => field(field(item, 'view'), 'id'),
			conversations,
		),
		projectDrafts: merged('projectDrafts', (item) => field(item, 'ownerId'), projectDrafts),
		archivedDrafts,
	}
}
/**
 * Which projects the metadata file holds when not all fit: those with attached files (an older
 * Namzu refuses the whole file when one has no owner in it), then those with unsent words, pins or a Pal, then those with no chat (the person's folders), then the most
 * recently used.
 */
function mainProjects(snapshot: DesktopConversationSnapshot): ReadonlySet<string> {
	const owners = new Set(snapshot.attachments.map((file) => file.ownerId))
	const rank = new Map<string, { score: number; updatedAt: string }>()
	const mark = (projectId: string, score: number, updatedAt = '') => {
		const was = rank.get(projectId)
		rank.set(projectId, {
			score: Math.max(was?.score ?? 0, score),
			updatedAt: was && was.updatedAt > updatedAt ? was.updatedAt : updatedAt,
		})
	}
	for (const { view, draft } of snapshot.conversations)
		mark(
			view.projectId,
			owners.has(view.id) ? 3 : draft || view.pinned || view.palId ? 2 : 0,
			view.updatedAt,
		)
	for (const item of snapshot.archivedDrafts ?? [])
		mark(item.projectId, owners.has(item.sessionId) ? 3 : 2)
	for (const item of snapshot.projectDrafts) {
		const owner = projectDraftOwner(item.ownerId)
		if (owner && item.draft) mark(owner.projectId, 2)
	}
	// A message box holding only a file may have no draft entry at all.
	for (const ownerId of owners) {
		const owner = projectDraftOwner(ownerId)
		if (owner) mark(owner.projectId, 3)
	}
	const ordered = snapshot.projects
		.map(({ id }) => ({ id, ...(rank.get(id) ?? { score: 1, updatedAt: '' }) }))
		.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt))
	return new Set(
		ordered
			.filter((item, at) => at < MAIN_PROJECTS || (item.score >= 2 && at < OLDER_MAX_PROJECTS))
			.map((item) => item.id),
	)
}
/** The lists of the projects named, as one of the two files holds them. */
function part<T extends Omit<DesktopConversationSnapshot, 'attachments'>>(
	snapshot: T,
	projects: ReadonlySet<string>,
): T {
	return {
		...snapshot,
		projects: snapshot.projects.filter((item) => projects.has(item.id)),
		conversations: snapshot.conversations.filter((item) => projects.has(item.view.projectId)),
		projectDrafts: snapshot.projectDrafts.filter((item) =>
			projects.has(projectDraftOwner(item.ownerId)?.projectId ?? ''),
		),
		...(snapshot.archivedDrafts
			? {
					archivedDrafts: snapshot.archivedDrafts.filter((item) => projects.has(item.projectId)),
				}
			: {}),
	}
}
/** The attached files of the projects named: of their message boxes and of their chats. */
function attachmentsOf(
	snapshot: DesktopConversationSnapshot,
	projects: ReadonlySet<string>,
): SavedDesktopAttachment[] {
	const sessions = new Map([
		...snapshot.conversations.map((item) => [item.view.id, item.view.projectId] as const),
		...(snapshot.archivedDrafts ?? []).map((item) => [item.sessionId, item.projectId] as const),
	])
	return snapshot.attachments.filter((file) =>
		projects.has(projectDraftOwner(file.ownerId)?.projectId ?? sessions.get(file.ownerId) ?? ''),
	)
}
/** What a file of attached files holds, told by each one and its owner: neither's bytes change. */
function blobKey(files: readonly SavedDesktopAttachment[]): string {
	return JSON.stringify(files.map((file) => [file.ownerId, file.view.id]))
}
/** The attached files that read and still belong somewhere, within the limits a write checks. */
function readableAttachments(
	stored: readonly unknown[],
	snapshot: Omit<DesktopConversationSnapshot, 'attachments'>,
	version: number,
	lost: SavedStateProblem['lost'],
): SavedDesktopAttachment[] {
	const sessions = new Set([
		...snapshot.conversations.map((item) => item.view.id),
		...(snapshot.archivedDrafts ?? []).map((item) => item.sessionId),
	])
	const projects = new Set([...snapshot.projects.map((item) => item.id), NO_PROJECT_DRAFT])
	const ids = new Set<string>()
	const batches = new Map<string, SavedDesktopAttachment[]>()
	const files: SavedDesktopAttachment[] = []
	let bytes = 0
	let dropped = 0
	for (const input of stored) {
		try {
			const file = attachment(known(input, ATTACHMENT_KEYS, lost))
			const owner = projectDraftOwner(file.ownerId)
			if (owner ? !projects.has(owner.projectId) : !sessions.has(file.ownerId)) {
				// Since version 2 the files of a removed session stay in the blob and mean nothing.
				if (!owner && version !== 1) continue
				throw new Error('Unknown saved attachment owner.')
			}
			if (ids.has(file.view.id) || bytes + file.view.size > MAX_SAVED_ATTACHMENT_BYTES)
				throw new Error('Saved attachment does not fit.')
			const batch = [...(batches.get(file.ownerId) ?? []), file]
			validateAttachmentBatch(batch)
			batches.set(file.ownerId, batch)
			ids.add(file.view.id)
			bytes += file.view.size
			files.push(file)
		} catch {
			dropped += 1
		}
	}
	if (lost.files !== 'all') lost.files += dropped
	return files
}
function sameAttachments(input: unknown[], previous: SavedDesktopAttachment[]): boolean {
	if (input.length !== previous.length) return false
	return input.every((input, at) => {
		try {
			const value = record(input, ['ownerId', 'view', 'draft', 'image', 'text'])
			const view = record(value.view, [
				'id',
				'name',
				'kind',
				'size',
				'mediaType',
				'preview',
				'notes',
				'context',
			])
			const before = previous[at] as SavedDesktopAttachment
			if (
				value.ownerId !== before.ownerId ||
				value.draft !== true ||
				value.text !== before.text ||
				['id', 'name', 'kind', 'size', 'mediaType', 'preview', 'notes', 'context'].some(
					(key) => view[key] !== before.view[key as keyof AttachmentView],
				)
			)
				return false
			if (value.image === undefined) return before.image === undefined
			const image = record(value.image, ['type', 'data', 'mediaType'])
			return (
				before.image !== undefined &&
				['type', 'data', 'mediaType'].every(
					(key) => image[key] === before.image?.[key as keyof ImageAttachment],
				)
			)
		} catch {
			return false
		}
	})
}
function cloneAttachments(files: SavedDesktopAttachment[]): SavedDesktopAttachment[] {
	return files.map((file) => ({
		...file,
		view: { ...file.view },
		...(file.image ? { image: { ...file.image } } : {}),
	}))
}
/** The file's bytes. A file over the limit is damaged; one that cannot be opened throws as `fs` does. */
function readBytes(path: string): Buffer {
	const descriptor = openSync(path, 'r')
	try {
		const info = fstatSync(descriptor)
		if (!info.isFile()) throw Object.assign(new Error('Not a file.'), { code: 'EISDIR' })
		if (info.size > MAX_FILE_BYTES) throw new DamagedFileError('Saved desktop file is too large.')
		const buffer = Buffer.alloc(Math.min(info.size + 1, MAX_FILE_BYTES + 1))
		let size = 0
		while (size < buffer.length) {
			const read = readSync(descriptor, buffer, size, buffer.length - size, null)
			if (!read) break
			size += read
		}
		if (size > info.size) throw new DamagedFileError('Saved desktop file changed while reading.')
		return buffer.subarray(0, size)
	} finally {
		closeSync(descriptor)
	}
}
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'
/** A file the system would not open, as opposed to one whose content does not read. */
const unopened = (error: unknown): boolean =>
	typeof (error as NodeJS.ErrnoException).code === 'string' && !missing(error)
/** The name a damaged original is kept under: the same bytes keep the same name, others never replace it. */
function asideName(path: string, bytes: Buffer): string {
	return `${path}.${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.bad`
}
/** A content over the limit would be read back as damaged, so it is never written. */
function bounded(data: string): string {
	if (Buffer.byteLength(data) > MAX_FILE_BYTES) throw new Error('Saved desktop file is too large.')
	return data
}

/** Main-owned local persistence. Image bytes are encoded only when draft attachments change. */
export class DesktopConversationStore {
	/** The attached files last asked to be saved, which the disk may not hold yet. */
	private latestAttachments: SavedDesktopAttachment[] = []
	/** The file of attached files each of the two files names now. */
	private cachedAttachmentFile?: string
	private moreAttachmentFile?: string
	/** The files of attached files on disk, by what they hold, so none is encoded again. */
	private blobs = new Map<string, string>()
	private committedMetadata?: string
	/** The second file as it is on disk, and the projects it holds. */
	private committedMore?: string
	private moreProjects = new Set<string>()
	/** What the last read could not bring back. */
	problem?: SavedStateProblem
	/** The file on disk must not be replaced: nothing this build could write would hold what it does. */
	private frozen = false
	constructor(
		private readonly directory: string,
		private readonly queue = new WriteQueue(),
	) {}
	/** Saves are accepted and nothing is written: what changes from here lives in memory only. */
	get readOnly(): boolean {
		return this.frozen
	}
	read(): DesktopConversationSnapshot | undefined {
		this.queue.flush()
		// Any explicit read retires the last commit assumption, even if the
		// current file is missing or invalid and needs to be repaired.
		this.committedMetadata = undefined
		this.committedMore = undefined
		this.moreProjects = new Set()
		this.latestAttachments = []
		this.cachedAttachmentFile = undefined
		this.moreAttachmentFile = undefined
		this.blobs = new Map()
		this.problem = undefined
		this.frozen = false
		const path = join(this.directory, METADATA_FILE)
		let bytes: Buffer | undefined
		let value: Record<string, unknown> | undefined
		/** The metadata file is there and the system would not open it: it stays as it is. */
		let held = false
		try {
			bytes = readBytes(path)
			value = object(JSON.parse(bytes.toString('utf8')))
		} catch (error) {
			held = unopened(error)
		}
		let version = value?.version
		const newer = typeof version === 'number' && version > NEWEST_VERSION
		if (
			value &&
			(!Number.isSafeInteger(version) ||
				(version as number) < 1 ||
				(!newer && !Array.isArray(value.projects) && !Array.isArray(value.conversations)))
		)
			value = undefined
		// There is a file and nothing in it reads: it is moved aside before anything is written.
		const gone = !held && value === undefined && existsSync(path)
		if (gone) {
			this.setAside(path)
			if (this.frozen) return undefined
			bytes = undefined
		}
		const lost = nothingLost()
		if (gone || held) lost.uncounted = true
		const more = this.readMore(lost)
		// A file that is there and cannot be opened stays as it is; what the others hold still comes back.
		let unopenedFile = held || more.unopened === true
		if (!value) {
			if (!more.value) {
				if (more.newer) return this.keepAsItIs('newer', lost)
				return unopenedFile ? this.keepAsItIs('unreadable', lost) : undefined
			}
			value = { version: 1, projects: [], conversations: [], projectDrafts: [] }
			version = 1
		}
		/** The attachment files as they were read, to keep a copy of before anything is replaced. */
		const blobFiles: { path: string; bytes?: Buffer }[] = []
		let newerFiles = more.newer
		const readBlob = (name: unknown): { name: string; stored: unknown[] } | undefined => {
			if (name === undefined) return
			if (typeof name !== 'string' || !ATTACHMENT_FILE.test(name)) {
				lost.files = 'all'
				return
			}
			const file: { path: string; bytes?: Buffer } = { path: join(this.directory, name) }
			blobFiles.push(file)
			try {
				file.bytes = readBytes(file.path)
				const blob = object(JSON.parse(file.bytes.toString('utf8')))
				if (typeof blob?.version === 'number' && blob.version > NEWEST_ATTACHMENT_VERSION)
					newerFiles = true
				if (!Array.isArray(blob?.attachments) || (blob.version !== 1 && !newerFiles))
					lost.files = 'all'
				else return { name, stored: blob.attachments }
			} catch (error) {
				if (unopened(error)) unopenedFile = true
				lost.files = 'all'
			}
		}
		const blob = readBlob(value.attachmentFile)
		const moreBlob = readBlob(more.value?.attachmentFile)
		// A stop between two writes can leave a file in both: the metadata file's is the newer.
		const fileId = (input: unknown) => object(object(input)?.view)?.id
		const inMain = new Set(blob?.stored.map(fileId))
		const stored = [
			...(blob?.stored ?? []),
			...(moreBlob?.stored.filter((item) => !inMain.has(fileId(item))) ?? []),
		]
		const moved = more.value ? movedProjects(value, more.value) : new Map()
		const saved = readable(more.value ? together(value, more.value, moved, lost) : value, lost)
		const snapshot = {
			...saved,
			attachments: readableAttachments(
				stored.map((item) => renamedOwner(item, moved)),
				saved,
				version as number,
				lost,
			),
		}
		if (newer || newerFiles || unopenedFile) {
			this.keepAsItIs(newer || newerFiles ? 'newer' : 'unreadable', lost)
			return snapshot
		}
		if (!lost.chats && !lost.drafts && !lost.files && !lost.other && !lost.uncounted) {
			this.latestAttachments = stored.map(attachment)
			this.cachedAttachmentFile = blob?.name
			this.moreAttachmentFile = moreBlob?.name
			for (const item of [blob, moreBlob])
				if (item) this.blobs.set(blobKey(item.stored.map(attachment)), item.name)
			return snapshot
		}
		// The originals go aside before anything replaces them. The attachment file is copied as well:
		// its name comes from its content, so what is kept of it may be written back under that name.
		try {
			for (const [file, content] of [
				[path, bytes],
				[join(this.directory, MORE_FILE), more.bytes],
				...blobFiles.map((item) => [item.path, item.bytes] as const),
			] as const) {
				if (!content) {
					// There and not read, so there is nothing to keep a copy from.
					if (existsSync(file)) throw new DamagedFileError(file)
					continue
				}
				const aside = asideName(file, content)
				if (!existsSync(aside)) atomicWrite(aside, content)
			}
		} catch {
			this.keepAsItIs('uncopied', lost)
			return snapshot
		}
		this.problem = { kind: 'partial', lost }
		// Written now, so that the next start reads a whole file and does not say this again.
		try {
			this.write(snapshot)
		} catch {}
		return snapshot
	}
	/** The second file, remembered as it is on disk so that no write takes from it unseen. */
	private readMore(lost: SavedStateProblem['lost']): {
		value?: Record<string, unknown>
		bytes?: Buffer
		newer: boolean
		unopened?: true
	} {
		let bytes: Buffer | undefined
		let value: Record<string, unknown> | undefined
		try {
			bytes = readBytes(join(this.directory, MORE_FILE))
			value = object(JSON.parse(bytes.toString('utf8')))
		} catch (error) {
			if (missing(error)) return { newer: false }
			// Not read at all, over the size limit included: no copy can be kept, so it is not replaced.
			if (!bytes) {
				lost.uncounted = true
				return { newer: false, unopened: true }
			}
		}
		// Asked before the shape: a newer Namzu may lay this file out in another way.
		const newer = typeof value?.version === 'number' && value.version > MORE_VERSION
		if (!value || !Array.isArray(value.projects) || !Array.isArray(value.conversations)) {
			if (newer) return { bytes, newer }
			lost.uncounted = true
			// Whatever it holds now is to be replaced, once a copy of it is kept.
			this.committedMore = ''
			return { bytes, newer: false }
		}
		this.committedMore = bytes?.toString('utf8')
		this.moreProjects = new Set(
			value.projects.flatMap((item) => {
				const id = object(item)?.id
				return typeof id === 'string' ? [id] : []
			}),
		)
		return { value, bytes, newer }
	}
	private keepAsItIs(
		kind: 'newer' | 'unreadable' | 'uncopied',
		lost: SavedStateProblem['lost'],
	): undefined {
		this.frozen = true
		this.problem = { kind, lost }
	}
	/** A file of which nothing reads is moved aside, so the next write does not replace the only copy. */
	private setAside(path: string): undefined {
		try {
			let name: string
			try {
				name = asideName(path, readBytes(path))
			} catch {
				name = `${path}.${randomUUID().slice(0, 12)}.bad`
			}
			renameSync(path, name)
		} catch {
			return this.keepAsItIs('uncopied', nothingLost())
		}
		this.problem = { kind: 'damaged', lost: nothingLost() }
	}
	/** Writes before it returns, after whatever was asked for earlier. */
	write(input: DesktopConversationSnapshot): void {
		const save = this.saving(input)
		if (!save) return
		this.queue.add(this, 'saveDrafts', save)
		let failure: { error: unknown } | undefined
		this.queue.flush((error, owner) => {
			if (owner === this) failure = { error }
		})
		if (failure) throw failure.error
	}
	/**
	 * Writes off the main thread, in the order asked. An invalid state throws here; a write that
	 * fails rejects the answer.
	 */
	writeSoon(input: DesktopConversationSnapshot): Promise<void> {
		const save = this.saving(input)
		return save ? this.queue.add(this, 'saveDrafts', save) : Promise.resolve()
	}
	/** The state as it is now, checked, ready to be written whenever its turn comes. */
	private saving(input: DesktopConversationSnapshot): FileSave | undefined {
		const value = record(input, [
			'version',
			'projects',
			'conversations',
			'projectDrafts',
			'archivedDrafts',
			'conversationTitles',
			'lastModels',
			'unreadPals',
			'collapsedSections',
			'sidebarFilter',
			'sidebarView',
			'attachments',
		])
		const incoming = array(value.attachments, 131_072)
		const attachments = sameAttachments(incoming, this.latestAttachments)
			? cloneAttachments(this.latestAttachments)
			: incoming.map(attachment)
		const checked = metadata(input)
		const snapshot = {
			...checked,
			// An empty box with no project holds nothing to save.
			projectDrafts: checked.projectDrafts.filter(
				(item) =>
					item.draft ||
					item.draftSettings ||
					projectDraftOwner(item.ownerId)?.projectId !== NO_PROJECT_DRAFT,
			),
			attachments,
		}
		validateOwners(snapshot)
		// Checked as any write is, so a caller learns of an invalid state either way.
		if (this.frozen) return
		this.latestAttachments = attachments
		return () => this.commit(snapshot)
	}
	/** The changes that bring the disk to `snapshot`, from what it holds when its turn comes. */
	private *commit(snapshot: DesktopConversationSnapshot): Generator<FileStep, void, void> {
		const { attachments: _attachments, ...all } = snapshot
		const main =
			all.projects.length > MAIN_PROJECTS
				? mainProjects(snapshot)
				: new Set(all.projects.map((item) => item.id))
		// The box with no project is never the metadata file's: an older Namzu refuses it.
		const rest = new Set([
			NO_PROJECT_DRAFT,
			...all.projects.flatMap((item) => (main.has(item.id) ? [] : [item.id])),
		])
		const previous = [this.cachedAttachmentFile, this.moreAttachmentFile]
		// Each file names only the attached files of the projects it holds.
		const attachmentFile = yield* this.blob(attachmentsOf(snapshot, main))
		// A project moving between the files is in both until the move is done, so a stop between two
		// writes loses nothing: what both hold is read from the metadata file. The second file is not
		// removed before that one is written: an emptied box may have given its words to it.
		yield* this.writeMore(snapshot, new Set([...rest, ...this.moreProjects]), false)
		previous.push(this.moreAttachmentFile)
		const saved = part(all, main)
		const content = `${JSON.stringify({ ...saved, version: saved.conversationTitles ? 3 : saved.archivedDrafts ? 2 : 1, ...(attachmentFile ? { attachmentFile } : {}) })}\n`
		if (content !== this.committedMetadata) {
			yield { path: join(this.directory, METADATA_FILE), data: bounded(content) }
			// Only a completed atomic commit can authorize skipping an identical write.
			this.committedMetadata = content
		}
		yield* this.writeMore(snapshot, rest, true)
		this.cachedAttachmentFile = attachmentFile
		const kept = [attachmentFile, this.moreAttachmentFile]
		this.blobs = new Map([...this.blobs].filter(([, name]) => kept.includes(name)))
		// Both files are committed. A failed cleanup leaves an unreferenced private blob.
		for (const name of new Set(previous))
			if (name && !kept.includes(name))
				yield { path: join(this.directory, name), remove: true, optional: true }
	}
	/** The file that holds these attached files, written when there is none on disk yet. */
	private *blob(
		files: readonly SavedDesktopAttachment[],
	): Generator<FileStep, string | undefined, void> {
		if (!files.length) return undefined
		const key = blobKey(files)
		const known = this.blobs.get(key)
		if (known) return known
		const data = `${JSON.stringify({
			version: 1,
			attachments: files.map((file) => {
				const { preview: _preview, ...view } = file.view
				return { ...file, view }
			}),
		})}\n`
		const name = `desktop-draft-attachments.${createHash('sha256').update(data).digest('hex')}.json`
		yield { path: join(this.directory, name), data: bounded(data) }
		this.blobs.set(key, name)
		return name
	}
	private *writeMore(
		snapshot: DesktopConversationSnapshot,
		projects: ReadonlySet<string>,
		mayRemove: boolean,
	): Generator<FileStep, void, void> {
		const { attachments: _attachments, ...all } = snapshot
		const held = part(all, projects)
		const files = attachmentsOf(snapshot, projects)
		const path = join(this.directory, MORE_FILE)
		// A box with no project is in no project's list, and may hold only files.
		if (!held.projects.length && !held.projectDrafts.length && !files.length) {
			if (!mayRemove) return
			this.moreAttachmentFile = undefined
			if (this.committedMore === undefined) return
			yield { path, remove: true }
			this.committedMore = undefined
			this.moreProjects = new Set()
			return
		}
		const attachmentFile = yield* this.blob(files)
		const content = `${JSON.stringify({
			version: attachmentFile ? MORE_VERSION : 1,
			projects: held.projects,
			conversations: held.conversations,
			projectDrafts: held.projectDrafts,
			...(held.archivedDrafts?.length ? { archivedDrafts: held.archivedDrafts } : {}),
			...(attachmentFile ? { attachmentFile } : {}),
		})}\n`
		if (content !== this.committedMore) {
			yield { path, data: bounded(content) }
			this.committedMore = content
			this.moreProjects = new Set(held.projects.map((item) => item.id))
		}
		this.moreAttachmentFile = attachmentFile
	}
}
