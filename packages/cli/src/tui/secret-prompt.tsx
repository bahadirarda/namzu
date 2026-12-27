/**
 * The hidden box for a command's password prompt (see `openAskpass`): what is typed is drawn as
 * dots, held only until Enter and given to the waiting program alone.
 */

import { Box, Text, useInput, usePaste } from 'ink'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { AskSecret, SecretRequest } from '../context/askpass.js'
import { holdKeys } from './held-keys.js'
import { truncateChoiceText, wrapChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

interface Waiting {
	readonly request: SecretRequest
	readonly done: (answer: string | undefined) => void
}

export interface SecretPromptState {
	readonly waiting: Waiting | undefined
	readonly ask: AskSecret
}

export function useSecretPrompt(): SecretPromptState {
	const [waiting, setWaiting] = useState<Waiting>()
	const ask = useCallback<AskSecret>(
		(request, signal) =>
			new Promise((resolve) => {
				if (signal.aborted) return resolve(undefined)
				let settled = false
				const done = (answer: string | undefined) => {
					if (settled) return
					settled = true
					signal.removeEventListener('abort', gone)
					setWaiting(undefined)
					resolve(answer)
				}
				const gone = () => done(undefined)
				signal.addEventListener('abort', gone, { once: true })
				setWaiting({ request, done })
			}),
		[],
	)
	return useMemo(() => ({ waiting, ask }), [waiting, ask])
}

export function SecretPrompt({
	secret,
	columns,
}: {
	secret: SecretPromptState
	columns: number
}) {
	return secret.waiting ? <SecretBox waiting={secret.waiting} columns={columns} /> : null
}

function SecretBox({ waiting, columns }: { waiting: Waiting; columns: number }) {
	// A ref and a count: what is typed never becomes part of a render's state.
	const typed = useRef('')
	const [length, setLength] = useState(0)
	const write = (value: string) => {
		typed.current = value
		setLength([...value].length)
	}
	// Held only while the box is drawn: a screen that does not show it keeps its own keys.
	useEffect(() => holdKeys(), [])
	// A paste arrives whole; the line breaks it may end with are not part of it.
	const add = (text: string) => {
		const clean = [...text].filter((char) => char >= ' ' && char !== '\u007f').join('')
		if (clean) write(typed.current + clean)
	}
	usePaste(add)
	useInput((input, key) => {
		if (key.escape || (key.ctrl && input === 'c')) return waiting.done(undefined)
		if (key.return) return waiting.done(typed.current)
		if (key.backspace || key.delete) return write([...typed.current].slice(0, -1).join(''))
		if (key.ctrl && input === 'u') return write('')
		if (key.ctrl || key.meta || key.tab) return
		add(input)
	})
	const { request } = waiting
	const width = Math.max(10, columns - 4)
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.focus} paddingX={1}>
			<Text color={theme.text.primary}>{wrapChoiceText(request.prompt, width).join('\n')}</Text>
			<Text color={theme.text.muted}>{truncateChoiceText(request.command, width)}</Text>
			<Text color={theme.text.primary}>
				{'•'.repeat(Math.min(length, width - 1))}
				<Text inverse> </Text>
			</Text>
			<Text color={theme.text.muted}>enter send · esc cancel</Text>
		</Box>
	)
}
