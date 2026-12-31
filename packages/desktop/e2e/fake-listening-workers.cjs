// Loaded with `-r` into the main process of the app under test by the dictation flow. It stands in
// for the two listening worker threads, so the app's own voice path runs without a speech model: the
// flow says what was heard (`globalThis.__heard.say`), and every voice-activity stream that is fed
// reports one short stretch of speech for it, which the recognizer then writes down.
const threads = require("node:worker_threads");
const { EventEmitter } = require("node:events");

/** Samples of the stretch reported for each thing said (0.3 s at 16 kHz). */
const STRETCH = 4800;
/** What was said, in order, and the point of the audio each was said at. */
const said = [];
const written = [];
/** Per stream: samples fed, and how many of `said` it has already reported. */
const streams = new Map();
globalThis.__heard = {
	/** Whether everything said has had its stretch of audio reported to some stream. */
	reported: () => [...streams.values()].some((stream) => stream.reported === said.length),
	/** The recognizer fails from here on. */
	fail() {
		this.failing = true;
	},
	say(text) {
		const fed = Math.max(0, ...[...streams.values()].map((stream) => stream.fed));
		said.push({ at: fed + STRETCH });
		written.push(text);
	},
};

function heardBy(message) {
	if (message.type === "vad-open") {
		streams.set(message.stream, { fed: 0, reported: said.length });
		return {};
	}
	if (message.type === "vad-close") {
		streams.delete(message.stream);
		return {};
	}
	if (message.type === "transcribe")
		return globalThis.__heard.failing ? { ok: false, message: "The stand-in recognizer failed." } : { text: written.shift() ?? "" };
	if (message.type !== "vad-feed" && message.type !== "vad-flush") return {};
	const stream = streams.get(message.stream);
	if (!stream) return { vad: { detected: false, segments: [] } };
	stream.fed += message.samples?.length ?? 0;
	const segments = [];
	while (stream.reported < said.length && stream.fed >= said[stream.reported].at)
		segments.push({ start: said[stream.reported++].at - STRETCH, length: STRETCH });
	return { vad: { detected: false, segments } };
}

const Real = threads.Worker;
threads.Worker = function Worker(url, options) {
	if (!String(url).includes("local-listening-worker")) return new Real(url, options);
	const worker = new EventEmitter();
	worker.postMessage = (message) =>
		setImmediate(() => worker.emit("message", { id: message.id, ok: true, ...heardBy(message) }));
	worker.terminate = async () => 0;
	worker.unref = () => {};
	worker.ref = () => {};
	return worker;
};
require("node:module").syncBuiltinESMExports();

// The app reads its own command line; take this preload back out of it.
const at = process.argv.indexOf(__filename);
if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);
