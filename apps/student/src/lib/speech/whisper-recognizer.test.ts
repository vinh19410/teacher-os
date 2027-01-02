// @vitest-environment jsdom
import {
	findSpeechModelFile,
	SPEECH_MODELS,
	WHISPER_TINY,
} from "@teacher-os/api/lib/speech-models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanTranscript, hasSpeech, SPEECH_SAMPLE_RATE } from "./audio-clip";
import type { WhisperReply, WhisperRequest } from "./whisper-protocol";
import { createWhisperRecognizer } from "./whisper-recognizer";

const BASE_URL = "https://api.example.test/public/speech-models/";
const tone = (seconds: number, level = 0.1) =>
	Float32Array.from({ length: seconds * SPEECH_SAMPLE_RATE }, (_, i) =>
		level === 0 ? 0 : level * Math.sin(i / 8),
	);

let samples = tone(2);
let workers: FakeWorker[] = [];

class FakeWorker {
	onmessage: ((event: { data: WhisperReply }) => void) | null = null;
	onerror: ((event: { message: string }) => void) | null = null;
	requests: WhisperRequest[] = [];
	terminate = vi.fn();
	constructor() {
		workers.push(this);
	}
	postMessage(request: WhisperRequest) {
		this.requests.push(request);
	}
	reply(data: WhisperReply) {
		this.onmessage?.({ data });
	}
}

class FakeOfflineAudioContext {
	async decodeAudioData() {
		return {
			length: samples.length,
			numberOfChannels: 1,
			getChannelData: () => samples,
		};
	}
}

const cached = new Set<string>();
const fetchMock = vi.fn(async () => new Response("{}"));
const clip = {
	arrayBuffer: async () => new ArrayBuffer(8),
} as unknown as Blob;
const create = () =>
	createWhisperRecognizer({
		baseUrl: BASE_URL,
		model: WHISPER_TINY,
		askBeforeDownload: false,
	});
const startRun = async (recognizer = create()) => {
	const requestCount = () =>
		workers.reduce((total, worker) => total + worker.requests.length, 0);
	const sent = requestCount();
	const controller = new AbortController();
	const onProgress = vi.fn();
	const result = recognizer.transcribe(clip, {
		signal: controller.signal,
		onProgress,
	});
	result.catch(() => {});
	await vi.waitFor(() => expect(requestCount()).toBe(sent + 1));
	return {
		recognizer,
		controller,
		onProgress,
		result,
		worker: workers.at(-1) as FakeWorker,
	};
};

beforeEach(() => {
	samples = tone(2);
	workers = [];
	cached.clear();
	sessionStorage.clear();
	fetchMock.mockClear();
	vi.stubGlobal("Worker", FakeWorker);
	vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
	vi.stubGlobal("fetch", fetchMock);
	vi.stubGlobal("caches", {
		open: async () => ({
			match: async (url: string) => (cached.has(url) ? new Response() : null),
		}),
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("whisper recognizer", () => {
	it("knows whether the model is cached, downloadable or not on the server", async () => {
		expect(await create().check()).toBe("download");
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect(await create().check()).toBe("unavailable");
		fetchMock.mockRejectedValueOnce(new TypeError("offline"));
		expect(await create().check()).toBe("unavailable");

		for (const file of WHISPER_TINY.files) {
			cached.add(`${BASE_URL}${WHISPER_TINY.dir}/${file.path}`);
		}
		fetchMock.mockClear();
		expect(await create().check()).toBe("ready");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("is unavailable without the browser features it needs", async () => {
		vi.stubGlobal("OfflineAudioContext", undefined);
		expect(await create().check()).toBe("unavailable");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("reports the download, returns the words and reuses the loaded worker", async () => {
		const first = await startRun();
		first.worker.reply({ type: "download", loaded: 1, total: 4 });
		first.worker.reply({ type: "prepare" });
		first.worker.reply({ type: "transcribe" });
		first.worker.reply({ type: "result", text: " I think so. " });
		expect(await first.result).toBe("I think so.");
		expect(first.onProgress.mock.calls.map(([event]) => event)).toEqual([
			{ stage: "download", loaded: 1, total: 4 },
			{ stage: "prepare" },
			{ stage: "transcribe" },
		]);

		samples = tone(2);
		const second = await startRun(first.recognizer);
		second.worker.reply({ type: "result", text: "Again" });
		expect(await second.result).toBe("Again");
		expect(workers).toHaveLength(1);
	});

	it("never starts the worker for silence", async () => {
		samples = tone(3, 0);
		const text = await create().transcribe(clip, {
			signal: new AbortController().signal,
			onProgress: vi.fn(),
		});
		expect(text).toBe("");
		expect(workers).toHaveLength(0);
	});

	it("stops the download when cancelled and can start again", async () => {
		const run = await startRun();
		run.controller.abort();
		await expect(run.result).rejects.toMatchObject({ code: "download" });
		expect(run.worker.terminate).toHaveBeenCalled();
		expect(await run.recognizer.check()).toBe("download");
	});

	it("keeps offering after a failed download but not after a device failure", async () => {
		const offline = await startRun();
		offline.worker.reply({ type: "error", code: "download", message: "x" });
		await expect(offline.result).rejects.toMatchObject({ code: "download" });
		expect(await offline.recognizer.check()).toBe("download");

		const weak = await startRun();
		weak.worker.reply({ type: "transcribe" });
		weak.worker.reply({ type: "error", code: "device", message: "x" });
		await expect(weak.result).rejects.toMatchObject({ code: "device" });
		expect(await weak.recognizer.check()).toBe("unavailable");
	});

	it("allows one more try when the program itself fails to start", async () => {
		const first = await startRun();
		first.worker.onerror?.({ message: "script failed" });
		await expect(first.result).rejects.toMatchObject({ code: "download" });
		expect(await first.recognizer.check()).toBe("download");

		samples = tone(2);
		const second = await startRun(first.recognizer);
		second.worker.onerror?.({ message: "script failed" });
		await expect(second.result).rejects.toMatchObject({ code: "device" });
		expect(await first.recognizer.check()).toBe("unavailable");
	});

	it("asks for another recording when the clip cannot be decoded", async () => {
		vi.spyOn(
			FakeOfflineAudioContext.prototype,
			"decodeAudioData",
		).mockRejectedValueOnce(new Error("empty"));
		const text = await create().transcribe(clip, {
			signal: new AbortController().signal,
			onProgress: vi.fn(),
		});
		expect(text).toBe("");
	});

	it("gives up when the worker goes quiet", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const run = await startRun();
		run.worker.reply({ type: "transcribe" });
		await vi.advanceTimersByTimeAsync(60_000);
		await expect(run.result).rejects.toMatchObject({ code: "device" });
		expect(run.worker.terminate).toHaveBeenCalled();
	});

	it("waits for a phone that was locked while recognising", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
		const show = (visible: boolean) => {
			hidden.mockReturnValue(!visible);
			document.dispatchEvent(new Event("visibilitychange"));
		};
		const run = await startRun();
		run.worker.reply({ type: "transcribe" });
		show(false);
		run.worker.reply({ type: "transcribe" });
		// Trang bị bỏ lúc đang ẩn rồi mở lại: máy vẫn được dùng tiếp.
		expect(await create().check()).toBe("download");
		await vi.advanceTimersByTimeAsync(120_000);
		show(true);
		expect(await create().check()).toBe("unavailable");
		await vi.advanceTimersByTimeAsync(30_000);
		run.worker.reply({ type: "result", text: "I think so" });
		await expect(run.result).resolves.toBe("I think so");
		hidden.mockRestore();
	});

	it("does not retry after the page was killed mid-recognition, even after a reload", async () => {
		sessionStorage.setItem("shadowing-recognizer-running", "1");
		expect(await create().check()).toBe("unavailable");
		window.dispatchEvent(new Event("pagehide"));
		expect(await create().check()).toBe("unavailable");
	});

	it("tries again after a plain reload or a page closed while downloading", async () => {
		const run = await startRun();
		run.worker.reply({ type: "download", loaded: 1, total: 2 });
		expect(await create().check()).toBe("download");
		run.worker.reply({ type: "transcribe" });
		expect(await create().check()).toBe("unavailable");
		window.dispatchEvent(new Event("pagehide"));
		expect(await create().check()).toBe("download");
	});
});

describe("clip checks", () => {
	it("tells speech from silence and short knocks", () => {
		expect(hasSpeech(tone(1))).toBe(true);
		expect(hasSpeech(tone(1, 0.001))).toBe(false);
		expect(hasSpeech(tone(0.1))).toBe(false);
	});

	it("drops sound notes and impossible word counts", () => {
		expect(cleanTranscript(" [BLANK_AUDIO] ", 3)).toBe("");
		expect(cleanTranscript("(music) Hello there.", 2)).toBe("Hello there.");
		expect(cleanTranscript("you ".repeat(60), 2)).toBe("");
	});
});

describe("model files", () => {
	it("serves every file the library asks for", () => {
		for (const model of SPEECH_MODELS) {
			for (const path of [
				"config.json",
				"generation_config.json",
				"preprocessor_config.json",
				"tokenizer.json",
				"tokenizer_config.json",
				"onnx/encoder_model_quantized.onnx",
				"onnx/decoder_model_merged_quantized.onnx",
			]) {
				expect(findSpeechModelFile(`${model.dir}/${path}`), path).toBeDefined();
			}
		}
	});
});
