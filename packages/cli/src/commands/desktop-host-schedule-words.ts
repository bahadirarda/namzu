/**
 * The words a host shows in place of the terminal's. A module of its own: the list of jobs reads it
 * at the start of the terminal app, which must not take the actions, the service and the scheduler
 * along with it.
 */

/**
 * The lifecycle code words its refusals for a terminal, with the command to run. Desktop never shows a
 * terminal command, so those clauses become what the person does in the app.
 */
export function withoutCommands(message: string): string {
	return message
		.replace(
			/; confirm it with `namzu schedule confirm [^`]*`/g,
			'; confirm it on the Scheduled tasks page first',
		)
		.replace(
			/; run namzu schedule confirm [\w.-]+ to confirm it again/g,
			'; review and confirm it on the Scheduled tasks page',
		)
		.replace(/; resume it with namzu schedule resume [\w.-]+/g, '; turn it on again')
		.replace(
			/; run namzu schedule confirm [\w.-]+/g,
			'; review and confirm it on the Scheduled tasks page',
		)
		.replace(
			/No schedule service is answering\. Run it from a terminal: namzu schedule run .*$/s,
			'Nothing is running scheduled tasks right now. Try again in a moment; if it stays like this, restart Namzu.',
		)
		.replace(
			/; pass --model <provider>\/<model> or pick one in namzu first/g,
			'. Sign in to a model service in Namzu first, then try again',
		)
		.replace(/ follow it with `namzu schedule history [^`]*`\./g, ' its runs show on this page.')
		.replace(
			/unmatched: allow with execution on the host lets .*$/s,
			'This task may run any call without asking, which only the terminal can confirm. Change it there.',
		)
		.replace(
			/ \(the job's expiry; give a new one with expires, or never to remove it\)/g,
			' (the task’s end date; remove the end date, or change it in the terminal)',
		)
		.replace(
			/; name it again with --deliver-to/g,
			'; this task hands its results to a conversation in its own folder, so keep that folder',
		)
		.replace(/(^|\s)--when:/g, '$1The schedule:')
		.replace(/(^|\s)--watch:/g, '$1The watch:')
		.replace(/(^|\s)--model\b/g, '$1the model')
}
