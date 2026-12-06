// The headers a scripted provider failure is answered with, shared by both scripted servers.
//
// The host retries a rate limit, a timeout or a server fault itself, and after the kernel's own
// short retries it resumes the paused turn on its own a few times (cli `acp-auto-resume`). A
// Retry-After over five minutes (AUTO_RESUME_MAX_ASKED_MS) is not waited for by either: the turn
// stops at once and offers Retry. A scripted failure that sets no wait of its own therefore asks
// for that long a one, so the window shows the stopped turn and not the countdown. A flow that
// wants the countdown sets its own header.
export function failureHeaders(step) {
	const headers = step.headers ?? {};
	const retried =
		step.status === 408 || step.status === 409 || step.status === 429 || step.status >= 500;
	const waits = Object.keys(headers).some((name) => name.toLowerCase() === "retry-after");
	return { ...(retried && !waits ? { "retry-after": "301" } : {}), ...headers };
}
