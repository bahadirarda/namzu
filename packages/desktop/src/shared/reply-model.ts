import type { ReplyModel } from './protocol.js'

/** Whether two choices start a reply on the same model. */
export function sameRoute(left: ReplyModel | undefined, right: ReplyModel | undefined): boolean {
	if (!left || !right) return left === right
	if (left.auto || right.auto) return left.auto === right.auto
	return left.provider === right.provider && left.model === right.model
}

export function replyModelName(model: ReplyModel): string {
	return model.auto ? 'Auto' : (model.label ?? model.model ?? model.provider ?? '')
}
