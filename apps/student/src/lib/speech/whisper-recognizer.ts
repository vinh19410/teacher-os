import {
	SPEECH_MODEL_PUBLIC_PATH,
	type SpeechModel,
	speechModelBytes,
	WHISPER_BASE,
	WHISPER_TINY,
} from "@teacher-os/api/lib/speech-models";
import {
	type ShadowingRecognizer,
	ShadowingRecognizerError,
} from "@teacher-os/ui/lib/shadowing-recognizer";
import { getApiBaseUrl } from "@/lib/repos/student";
import {
	cleanTranscript,
	decodeClip,
	hasSpeech,
	SPEECH_SAMPLE_RATE,
} from "./audio-clip";
import {
	SPEECH_MODEL_CACHE,
	type WhisperReply,
	type WhisperRequest,
} from "./whisper-protocol";

/** Worker im lặng lâu hơn mức này thì coi như hỏng. */
const WORKER_SILENCE_MS = 60_000;
/** Mô hình chiếm vài trăm MB bộ nhớ, nên trả lại khi học viên ngừng luyện. */
const WORKER_IDLE_MS = 180_000;
const CHECK_TIMEOUT_MS = 4_000;
/** Phần chạy WebAssembly tải kèm mô hình, tính theo dung lượng đã nén. */
const RUNTIME_DOWNLOAD_BYTES = 5_000_000;
/** Còn lại sau khi trang bị hệ điều hành đóng vì hết bộ nhớ giữa lúc nhận diện. */
const RUNNING_KEY = "shadowing-recognizer-running";

/** Module WebAssembly nhỏ nhất có lệnh SIMD, thứ mà mô hình cần. */
const SIMD_MODULE = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
	0, 65, 0, 253, 15, 253, 98, 11,
]);

function isSupported(): boolean {
	return (
		typeof Worker === "function" &&
		typeof OfflineAudioContext === "function" &&
		typeof WebAssembly === "object" &&
		WebAssembly.validate(SIMD_MODULE)
	);
}

let runningHere = false;

function setRunning(running: boolean): void {
	if (runningHere === running) return;
	runningHere = running;
	try {
		if (running) sessionStorage.setItem(RUNNING_KEY, "1");
		else sessionStorage.removeItem(RUNNING_KEY);
	} catch {
		// Trình duyệt chặn lưu trữ: chỉ mất phần tránh lặp lại sự cố.
	}
}

function crashedBefore(): boolean {
	try {
		return sessionStorage.getItem(RUNNING_KEY) !== null;
	} catch {
		return false;
	}
}

export function createWhisperRecognizer(options: {
	baseUrl: string;
	model: SpeechModel;
	askBeforeDownload: boolean;
}): ShadowingRecognizer {
	const { baseUrl, model, askBeforeDownload } = options;
	const fileUrl = (path: string) => `${baseUrl}${model.dir}/${path}`;
	let unusable = crashedBefore();
	let loadFailures = 0;
	let worker: Worker | null = null;
	let idleTimer: ReturnType<typeof setTimeout> | undefined;

	const stopWorker = () => {
		clearTimeout(idleTimer);
		worker?.terminate();
		worker = null;
	};

	const isCached = async () => {
		try {
			const cache = await caches.open(SPEECH_MODEL_CACHE);
			const weights = model.files.filter((file) => file.path.endsWith(".onnx"));
			const found = await Promise.all(
				weights.map((file) => cache.match(fileUrl(file.path))),
			);
			return found.every(Boolean);
		} catch {
			return false;
		}
	};

	const run = (
		samples: Float32Array,
		{ signal, onProgress }: Parameters<ShadowingRecognizer["transcribe"]>[1],
	) =>
		new Promise<string>((resolve, reject) => {
			clearTimeout(idleTimer);
			worker ??= new Worker(new URL("./whisper-worker.ts", import.meta.url), {
				type: "module",
			});
			const active = worker;
			let stage: WhisperReply["type"] | null = null;
			let silenceTimer: ReturnType<typeof setTimeout> | undefined;

			const settle = () => {
				clearTimeout(silenceTimer);
				signal.removeEventListener("abort", onAbort);
				document.removeEventListener("visibilitychange", onVisibility);
				active.onmessage = null;
				active.onerror = null;
				setRunning(false);
			};
			const fail = (code: "download" | "device", message: string) => {
				settle();
				stopWorker();
				console.warn(`[speech] ${stage ?? "start"}: ${code}, ${message}`);
				// Chưa nghe tới bản ghi mà đã hỏng thì có thể chỉ là tệp chương trình tải
				// lỗi: cho thử lại một lần trước khi kết luận máy không chạy được.
				if (code === "device" && stage !== "transcribe") loadFailures += 1;
				unusable =
					code === "device" && (stage === "transcribe" || loadFailures > 1);
				reject(
					new ShadowingRecognizerError(
						unusable ? "device" : "download",
						message,
					),
				);
			};
			const onAbort = () => {
				settle();
				stopWorker();
				reject(new ShadowingRecognizerError("download", "cancelled"));
			};
			const watch = () => {
				clearTimeout(silenceTimer);
				silenceTimer = setTimeout(() => {
					// Khóa màn hình hay sang ứng dụng khác thì worker có thể bị ngưng theo:
					// đếm lại từ lúc học viên quay về.
					if (document.hidden) return;
					fail(stage === "download" ? "download" : "device", "timed out");
				}, WORKER_SILENCE_MS);
			};

			const onVisibility = () => {
				// Hệ điều hành có thể bỏ hẳn trang đang ẩn mà không báo trước: đó không
				// phải là máy hết bộ nhớ vì nhận diện.
				setRunning(
					!document.hidden && (stage === "prepare" || stage === "transcribe"),
				);
				watch();
			};

			signal.addEventListener("abort", onAbort);
			document.addEventListener("visibilitychange", onVisibility);
			active.onerror = (event) => fail("device", event.message);
			active.onmessage = ({ data }: MessageEvent<WhisperReply>) => {
				watch();
				if (data.type !== "error") stage = data.type;
				if (data.type !== "result" && data.type !== "error") {
					setRunning(data.type !== "download");
				}
				switch (data.type) {
					case "download":
						onProgress({
							stage: "download",
							loaded: data.loaded,
							total: data.total,
						});
						break;
					case "result":
						settle();
						loadFailures = 0;
						idleTimer = setTimeout(stopWorker, WORKER_IDLE_MS);
						resolve(data.text);
						break;
					case "error":
						fail(data.code, data.message);
						break;
					default:
						onProgress({ stage: data.type });
				}
			};
			watch();
			const request: WhisperRequest = { baseUrl, model: model.dir, samples };
			active.postMessage(request, [samples.buffer]);
		});

	// Tải lại hay đóng trang giữa chừng là bình thường, không phải hết bộ nhớ. Dấu
	// do lần trước để lại thì giữ nguyên.
	window.addEventListener("pagehide", () => setRunning(false));

	return {
		downloadBytes: speechModelBytes(model) + RUNTIME_DOWNLOAD_BYTES,
		askBeforeDownload,
		async check() {
			if (unusable || !isSupported()) return "unavailable";
			if (await isCached()) return "ready";
			try {
				const res = await fetch(fileUrl("config.json"), {
					// Bản cũ trong cache không cho biết mô hình còn trên máy chủ hay không.
					cache: "no-store",
					credentials: "omit",
					signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
				});
				return res.ok ? "download" : "unavailable";
			} catch {
				// Chưa biết có tải được không thì không mời tải; lượt ghi sau dò lại.
				return "unavailable";
			}
		},
		async transcribe(clip, runOptions) {
			let samples: Float32Array;
			try {
				samples = await decodeClip(clip);
			} catch (error) {
				// Bản ghi rỗng hoặc quá ngắn: mời nói lại.
				console.warn("[speech] clip could not be decoded", error);
				return "";
			}
			if (runOptions.signal.aborted) {
				throw new ShadowingRecognizerError("download", "cancelled");
			}
			if (!hasSpeech(samples)) return "";
			const seconds = samples.length / SPEECH_SAMPLE_RATE;
			return cleanTranscript(await run(samples, runOptions), seconds);
		},
	};
}

let shared: ShadowingRecognizer | null = null;

/** Một recognizer cho cả phiên, để mô hình đã nạp dùng lại được giữa các bài. */
export function whisperRecognizer(): ShadowingRecognizer {
	if (!shared) {
		const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
		const device = navigator as Navigator & {
			deviceMemory?: number;
			connection?: { saveData?: boolean };
		};
		const small = touch || (device.deviceMemory ?? 8) < 4;
		shared = createWhisperRecognizer({
			baseUrl: `${getApiBaseUrl()}${SPEECH_MODEL_PUBLIC_PATH}`,
			model: small ? WHISPER_TINY : WHISPER_BASE,
			askBeforeDownload: touch || device.connection?.saveData === true,
		});
	}
	return shared;
}
