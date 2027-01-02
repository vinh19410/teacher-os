import {
	type AutomaticSpeechRecognitionPipeline,
	env,
	pipeline,
} from "@huggingface/transformers";
import ortModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import {
	SPEECH_MODEL_CACHE,
	type WhisperReply,
	type WhisperRequest,
} from "./whisper-protocol";

/**
 * Chạy Whisper ngoài luồng chính. Tệp này là nơi duy nhất nạp transformers.js,
 * nên thư viện chỉ được tải khi có một bản ghi cần nhận diện.
 */
const scope = self as unknown as {
	onmessage: ((event: MessageEvent<WhisperRequest>) => void) | null;
	postMessage: (reply: WhisperReply) => void;
};

const SLOW_RUNTIME_MS = 500;

/**
 * Tải phần chạy WebAssembly. Mạng chậm thì báo đang tải và báo tiếp mỗi khi có
 * thêm dữ liệu, để bên chờ không tưởng máy bị treo.
 */
async function fetchRuntime(): Promise<ArrayBuffer> {
	const report = () =>
		scope.postMessage({ type: "download", loaded: 0, total: 0 });
	const timer = setTimeout(report, SLOW_RUNTIME_MS);
	try {
		const response = await fetch(ortWasmUrl);
		if (!response.ok) throw new Error(`runtime HTTP ${response.status}`);
		if (!response.body) return await response.arrayBuffer();
		const reader = response.body.getReader();
		const chunks: Uint8Array<ArrayBuffer>[] = [];
		let reportedAt = performance.now();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			if (performance.now() - reportedAt > 1_000) {
				reportedAt = performance.now();
				report();
			}
		}
		return await new Blob(chunks).arrayBuffer();
	} finally {
		clearTimeout(timer);
	}
}

let recognizer: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

async function load(
	{ baseUrl, model }: WhisperRequest,
	onDownload: (pending: boolean) => void,
): Promise<AutomaticSpeechRecognitionPipeline> {
	env.allowLocalModels = false;
	env.cacheKey = SPEECH_MODEL_CACHE;
	env.useWasmCache = false;
	env.remoteHost = baseUrl;
	env.remotePathTemplate = "{model}/";
	let fetching = false;
	env.fetch = (input, init) => {
		const url = String(input);
		// Thư viện mặc định gọi ra Hugging Face và CDN; ở đây chỉ dùng máy chủ LMS.
		if (!url.startsWith(`${baseUrl}${model}/`)) {
			return Promise.reject(new Error("blocked model request"));
		}
		if (!fetching && !new Headers(init?.headers).has("range")) {
			fetching = true;
			onDownload(true);
			// Chưa biết tổng dung lượng, nhưng phải báo ngay là đang chờ mạng.
			scope.postMessage({ type: "download", loaded: 0, total: 0 });
		}
		return fetch(url, { ...init, credentials: "omit" });
	};
	// Tự tải để lỗi mạng ở đây được báo là lỗi tải, không phải máy không chạy được.
	onDownload(true);
	const wasmBinary = await fetchRuntime();
	onDownload(false);
	scope.postMessage({ type: "prepare" });
	const wasm = env.backends.onnx.wasm;
	if (!wasm) throw new Error("WebAssembly backend is missing");
	wasm.numThreads = 1;
	wasm.wasmBinary = wasmBinary;
	wasm.wasmPaths = {
		mjs: new URL(ortModuleUrl, self.location.href).href,
		wasm: new URL(ortWasmUrl, self.location.href).href,
	};

	let lastPercent = -1;
	return pipeline("automatic-speech-recognition", model, {
		dtype: "q8",
		device: "wasm",
		progress_callback: (event) => {
			if (!fetching || event.status !== "progress_total" || !event.total)
				return;
			const percent = Math.floor((event.loaded / event.total) * 100);
			if (percent === lastPercent) return;
			lastPercent = percent;
			if (event.loaded < event.total) {
				scope.postMessage({
					type: "download",
					loaded: event.loaded,
					total: event.total,
				});
				return;
			}
			onDownload(false);
			scope.postMessage({ type: "prepare" });
		},
	});
}

scope.onmessage = async ({ data }) => {
	let downloading = false;
	try {
		if (!recognizer) scope.postMessage({ type: "prepare" });
		recognizer ??= load(data, (pending) => {
			downloading = pending;
		});
		const transcribe = await recognizer;
		downloading = false;
		scope.postMessage({ type: "transcribe" });
		const { text } = await transcribe(data.samples, { max_new_tokens: 128 });
		scope.postMessage({ type: "result", text });
	} catch (error) {
		recognizer = null;
		scope.postMessage({
			type: "error",
			code: downloading ? "download" : "device",
			message: error instanceof Error ? error.message : String(error),
		});
	}
};
