import { Dialog } from '@base-ui/react/dialog'
import { type RefObject, useRef, useState } from 'react'
import type { CommandShortcuts } from '../shared/commands.js'
import {
	type SheetPlatform,
	chordSpoken,
	filterShortcutSheet,
	shortcutSheet,
} from '../shared/shortcut-sheet.js'
import { XIcon } from './icons.js'
import { foldSearchText } from './text-fold.js'
import './command-palette.css'
import './shortcuts-sheet.css'

export function sheetPlatform(navigatorPlatform: string): SheetPlatform {
	if (/Mac/i.test(navigatorPlatform)) return 'darwin'
	if (/Win/i.test(navigatorPlatform)) return 'win32'
	return 'linux'
}

/** Every keyboard shortcut in one dialog, by group, searchable. It reads the table the keys use. */
export function ShortcutsSheet({
	open,
	onOpenChange,
	overrides,
	sending,
	platform,
	fallbackFocusRef,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
	overrides?: CommandShortcuts
	/** The choices made about sending, which change two of the keys. */
	sending?: Parameters<typeof shortcutSheet>[2]
	platform: SheetPlatform
	fallbackFocusRef?: RefObject<HTMLElement | null>
}) {
	const input = useRef<HTMLInputElement>(null)
	const [query, setQuery] = useState('')
	const groups = filterShortcutSheet(
		shortcutSheet(platform, overrides, sending),
		query,
		foldSearchText,
	)
	return (
		<Dialog.Root
			open={open}
			onOpenChange={(next) => {
				if (!next) setQuery('')
				onOpenChange(next)
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="command-palette-backdrop" />
				<Dialog.Viewport className="command-palette-viewport">
					<Dialog.Popup
						className="command-palette-popup shortcuts-sheet"
						initialFocus={input}
						finalFocus={() => fallbackFocusRef?.current ?? true}
					>
						<Dialog.Title className="command-palette-accessible">Keyboard shortcuts</Dialog.Title>
						<div className="shortcuts-sheet-head">
							<h2 className="shortcuts-sheet-title">Keyboard shortcuts</h2>
							<Dialog.Close className="command-palette-close" aria-label="Close shortcuts">
								<XIcon aria-hidden="true" />
							</Dialog.Close>
						</div>
						<div className="shortcuts-sheet-search">
							<input
								ref={input}
								type="search"
								className="command-palette-input shortcuts-sheet-input"
								aria-label="Search shortcuts"
								placeholder="Search shortcuts"
								autoComplete="off"
								spellCheck={false}
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</div>
						<div className="shortcuts-sheet-list">
							{groups.length === 0 && (
								<output className="shortcuts-sheet-empty">No matching shortcuts.</output>
							)}
							{groups.map(({ group, rows }) => (
								<section key={group} className="shortcuts-sheet-group" aria-label={group}>
									<h3 className="command-palette-group-label">{group}</h3>
									{rows.map((item) => (
										<div key={item.id} className="shortcuts-sheet-row" data-command={item.id}>
											<span className="shortcuts-sheet-label">{item.label}</span>
											<span className="shortcuts-sheet-chords">
												{item.chords.length === 0 && (
													<span className="shortcuts-sheet-unset">Not set</span>
												)}
												{item.chords.map((keys) => (
													<span key={keys.join('+')} className="shortcuts-sheet-chord">
														<span className="command-palette-accessible">
															{chordSpoken(keys, platform)}
														</span>
														<span className="shortcuts-sheet-keys" aria-hidden="true">
															{keys.map((key, index) => (
																// biome-ignore lint/suspicious/noArrayIndexKey: a chord can repeat a key name
																<kbd key={`${key}-${index}`}>{key}</kbd>
															))}
														</span>
													</span>
												))}
											</span>
										</div>
									))}
								</section>
							))}
						</div>
						<footer className="command-palette-footer" aria-hidden="true">
							<span>
								<kbd>Esc</kbd>
								Close
							</span>
							<span>Change any of these in Settings, under Keyboard.</span>
						</footer>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
