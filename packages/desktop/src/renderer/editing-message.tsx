import { type ReactNode, createContext, useEffect, useRef } from 'react'
import type { ComposerEnterBehavior } from '../shared/composer-sending.js'
import type { AttachmentView, ChatMessage } from '../shared/protocol.js'
import { type LineReference, formatReferenceDraft } from './line-reference.js'
import { type PasteRange, addPaste, isMaterialPaste, trackEdit } from './paste-ranges.js'
import { PersonText } from './person-text.js'
import { Button } from './ui/button.js'
import { focusOwedBox } from './use-home.js'
import './editing-message.css'

/** The person's last message while it is changed where it stands. */
export interface EditingMessage {
	/** The message being replaced, by its id in the transcript. */
	messageId: string
	/** The words it had before, and the words it has now. */
	original: string
	value: string
	/** The files and passages named after the words; they are shown, and kept as they are. */
	references: LineReference[]
	/** Files of the message that can no longer be read, so the new one goes without them. */
	missing?: readonly string[]
	/** What of the words was pasted, kept so the engine still hears of it. */
	pasted: readonly PasteRange[]
	/** Files the message carried; they go with it when it is sent again. */
	files: AttachmentView[]
	sending?: boolean
	/** The words as they were last sent in the message's place, until that try is refused. */
	sent?: string
	/** Brought back after a restart, not opened by a press: it does not take the cursor. */
	restored?: boolean
	/** The last try was refused: leaving the edit puts its words in the message box. */
	refused?: boolean
}

/**
 * What an edit comes to once its message is no longer the last one: nothing while it is, or while
 * the words sent in its place may still be refused, and else the changed words nobody has sent, or
 * no words where there are none to keep.
 */
export function leftEdit(
	edit: EditingMessage,
	messages: readonly ChatMessage[],
	/** Which message one sent from here takes the place of. */
	replacedBy: (messageId: string) => string | undefined = () => undefined,
): { words: string } | undefined {
	const said = messages.filter(
		(message) => message.role === 'user' && !message.unsent && !message.hidden,
	)
	const last = said.at(-1)
	if (edit.sending || !last || last.messageId === edit.messageId) return undefined
	const takesItsPlace = (message: ChatMessage) =>
		!!message.messageId && replacedBy(message.messageId) === edit.messageId
	const stands = said.some((message) => message.messageId === edit.messageId)
	// While the message is still there the new words are not yet taken: a refusal brings the editor
	// back with them.
	if (stands && takesItsPlace(last)) return undefined
	const replaced = said.some(takesItsPlace) || (edit.sent === edit.value && !stands)
	return { words: replaced || edit.value === edit.original ? '' : edit.value }
}

/**
 * Whether the words last sent in the message's place were refused: the copy that did not go stands
 * unsent. Such words took no message's place, whatever leaves the conversation afterwards.
 */
export function refusedTry(
	edit: EditingMessage,
	messages: readonly ChatMessage[],
	replacedBy: (messageId: string) => string | undefined,
): boolean {
	return (
		!edit.sending &&
		edit.sent !== undefined &&
		messages.some(
			(message) =>
				message.unsent && !!message.messageId && replacedBy(message.messageId) === edit.messageId,
		)
	)
}

/** The message that is drawn as an editor, for the transcript. */
export const EditingMessageContext = createContext<{
	messageId: string
	/** The files that go with the new words, shown above the editor. */
	files?: AttachmentView[]
	editor: ReactNode
} | null>(null)

/**
 * What a key press in the editor does. Escape leaves; Enter saves as it sends from the message box,
 * by the person's own choice for it, and Enter with Ctrl or Cmd always saves.
 */
export function editorKey(
	event: {
		key: string
		shiftKey: boolean
		altKey: boolean
		ctrlKey: boolean
		metaKey: boolean
		composing: boolean
	},
	value: string,
	behavior: ComposerEnterBehavior = 'enter',
): 'save' | 'cancel' | undefined {
	if (event.composing) return undefined
	if (event.key === 'Escape') return 'cancel'
	if (event.key !== 'Enter' || event.altKey || event.shiftKey) return undefined
	if (event.ctrlKey || event.metaKey) return 'save'
	if (behavior === 'always' || (behavior === 'multiline' && value.includes('\n'))) return undefined
	return 'save'
}

export function MessageEditor({
	editing,
	ran,
	refused = false,
	enterBehavior,
	onChange,
	onSave,
	onCancel,
}: {
	editing: EditingMessage
	/** The reply being replaced did things that stay done. */
	ran: boolean
	/** The engine refused the last try, which left the words here. */
	refused?: boolean
	enterBehavior?: ComposerEnterBehavior
	onChange: (value: string, pasted: readonly PasteRange[]) => void
	onSave: () => void
	onCancel: () => void
}) {
	const box = useRef<HTMLTextAreaElement>(null)
	const paste = useRef<{ start: number; text: string } | undefined>(undefined)
	const { value, sending, files, references, restored } = editing
	const canSave = !sending && (value.trim() !== '' || files.length > 0 || references.length > 0)
	// biome-ignore lint/correctness/useExhaustiveDependencies: only its arrival moves the cursor.
	useEffect(() => {
		const element = box.current
		if (restored) focusOwedBox(element)
		else element?.focus()
		element?.setSelectionRange(element.value.length, element.value.length)
	}, [])
	return (
		<div className="message-editor" data-find-skip>
			{references.length > 0 && <PersonText plain text={formatReferenceDraft('', references)} />}
			<textarea
				ref={box}
				dir="auto"
				aria-label="Edit your message"
				rows={1}
				value={value}
				readOnly={sending}
				onPaste={(event) => {
					const text = event.clipboardData.getData('text/plain')
					paste.current = isMaterialPaste(text)
						? { start: event.currentTarget.selectionStart, text }
						: undefined
				}}
				onChange={(event) => {
					const next = event.target.value
					let pasted = trackEdit(editing.pasted, value, next)
					if (paste.current)
						pasted = addPaste(pasted, next, paste.current.start, paste.current.text)
					paste.current = undefined
					onChange(next, pasted)
				}}
				onKeyDown={(event) => {
					const action = editorKey(
						{
							key: event.key,
							shiftKey: event.shiftKey,
							altKey: event.altKey,
							ctrlKey: event.ctrlKey,
							metaKey: event.metaKey,
							composing: event.nativeEvent.isComposing || event.keyCode === 229,
						},
						value,
						enterBehavior,
					)
					if (!action) return
					// Its own keys: Escape here must not also stop a reply or close a panel.
					event.preventDefault()
					event.stopPropagation()
					if (action === 'cancel') onCancel()
					else if (canSave && !event.repeat) onSave()
				}}
			/>
			<p className="message-editor-note">
				Sending replaces this message and its reply.
				{ran ? ' What Namzu already did is not undone: changed files stay changed.' : null}
				{editing.missing?.length
					? ` Couldn’t bring back ${editing.missing.join(', ')}. Sending leaves it out.`
					: null}
			</p>
			<div className="message-editor-actions">
				{refused && !sending && <span className="unsent-mark">Not sent</span>}
				<Button type="button" variant="ghost" size="sm" disabled={sending} onClick={onCancel}>
					Cancel
				</Button>
				<Button type="button" size="sm" disabled={!canSave} onClick={onSave}>
					Send
				</Button>
			</div>
		</div>
	)
}
