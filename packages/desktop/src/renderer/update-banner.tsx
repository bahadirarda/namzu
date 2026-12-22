import type { UpdateState } from '../shared/update-protocol.js'
import { UpdateNotice } from './update-notice.js'

/**
 * @deprecated The floating line is gone and nothing draws this: `UpdateNotice` is the app's one
 * notice. It stays only while update-model.test.ts imports it, so the package still type-checks;
 * remove it together with those cases.
 */
export function UpdateBanner({
	state,
}: {
	state: UpdateState
	onAction: (action: string) => void
}) {
	return <UpdateNotice controls={{ state, onOpen: () => {}, onCheck: () => {} }} />
}
