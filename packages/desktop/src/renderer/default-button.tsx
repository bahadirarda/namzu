import { Button } from './ui/button.js'

/**
 * The "Use default" button every settings row shares. When there is nothing to put back it keeps
 * its place but is hidden and cannot be reached, so the row never changes size when a value moves.
 */
export function DefaultButton({
	label,
	defaultText,
	idle,
	lockedByLayer,
	onClick,
}: {
	label: string
	defaultText?: string
	idle?: boolean
	lockedByLayer?: boolean
	onClick: () => void
}) {
	return (
		<Button
			variant="ghost-muted"
			size="xs"
			data-idle={idle || undefined}
			disabled={idle}
			tabIndex={idle ? -1 : undefined}
			aria-hidden={idle || undefined}
			// The button must not take the focus from a field first: leaving a field saves what is
			// typed in it, which is the opposite of asking for the default.
			onMouseDown={(event) => event.preventDefault()}
			onClick={onClick}
			aria-label={
				lockedByLayer ? `Remove your saved value for ${label}` : `Use the default for ${label}`
			}
			title={!lockedByLayer && defaultText ? `Default · ${defaultText}` : undefined}
		>
			{lockedByLayer ? 'Remove my saved value' : 'Use default'}
		</Button>
	)
}
