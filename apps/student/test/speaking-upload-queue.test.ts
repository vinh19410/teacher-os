import {
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
} from "@teacher-os/api/contracts";
import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";
import {
	SPEAKING_UPLOAD_CONCURRENCY,
	SPEAKING_VIDEO_EXTRACT_CONCURRENCY,
	SpeakingUploadQueueManager,
} from "@/lib/speaking-upload-queue";

function makeAudioFile(
	name: string,
	size = 1024,
	lastModified = 1_700_000_000_000,
	type = "audio/mpeg",
): File {
	const f = new File(["a"], name, { type, lastModified });
	Object.defineProperty(f, "size", { value: size });
	return f;
}

function makeVideoFile(
	name: string,
	size = 4096,
	lastModified = 1_700_000_000_000,
	type = "video/mp4",
): File {
	const f = new File(["v"], name, { type, lastModified });
	Object.defineProperty(f, "size", { value: size });
	return f;
}

function deferred<T>() {
	let resolve!: (val: T) => void;
	let reject!: (err: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function uploadResp(id: string, name: string, position: number, size = 1024) {
	return {
		item: {
			id,
			position,
			name,
			type: "audio/mpeg",
			size,
			uploadedAt: "2026-12-17T10:00:00.000Z",
		},
		media: {
			name,
			type: "audio/mpeg",
			size,
			uploadedAt: "2026-12-17T10:00:00.000Z",
		},
		count: position,
	};
}

describe("SpeakingUploadQueueManager — 2-tier Strict FIFO & Partial Acceptance", () => {
	it("chốt hằng số concurrency: Tầng 1 extract = 1, Tầng 2 upload = 1 (Strict FIFO)", () => {
		expect(SPEAKING_VIDEO_EXTRACT_CONCURRENCY).toBe(1);
		expect(SPEAKING_UPLOAD_CONCURRENCY).toBe(1);
	});

	it("Strict FIFO (uploadConcurrency = 1): request #2 chỉ chạy sau khi #1 xong và giữ đúng thứ tự chọn [vid1, audio2]", async () => {
		let savedCount = 0;
		const uploadOrder: string[] = [];
		const extractDeferred = deferred<{
			ok: true;
			file: File;
			type: "audio/mp4";
			method: "demux";
		}>();
		const uploadDeferreds = [
			deferred<ReturnType<typeof uploadResp>>(),
			deferred<ReturnType<typeof uploadResp>>(),
		];
		let uploadIdx = 0;

		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => savedCount,
			extractAudio: vi.fn(() => extractDeferred.promise),
			uploadFile: vi.fn((file) => {
				uploadOrder.push(file.name);
				const def = uploadDeferreds[uploadIdx++];
				if (!def) throw new Error("unexpected upload");
				return def.promise;
			}),
			onItemUploaded: () => {
				savedCount += 1;
			},
		});

		const vid1 = makeVideoFile("part1.mp4", 20 * 1024 * 1024);
		const audio2 = makeAudioFile("part2.mp3", 2048);

		queue.enqueueFiles([vid1, audio2]);
		// Video đầu đang tách → audio2 đứng sau PHẢI chờ để giữ thứ tự File 1 -> File 2
		expect(uploadOrder).toEqual([]);

		const extractedAudio = makeAudioFile(
			"part1.m4a",
			512,
			vid1.lastModified,
			"audio/mp4",
		);
		extractDeferred.resolve({
			ok: true,
			file: extractedAudio,
			type: "audio/mp4",
			method: "demux",
		});

		await vi.waitFor(() => {
			expect(uploadOrder).toEqual(["part1.m4a"]);
		});
		// Request #2 chưa bắt đầu khi #1 chưa hoàn thành
		expect(uploadOrder).toHaveLength(1);

		uploadDeferreds[0]?.resolve(uploadResp("m1", "part1.m4a", 1));
		await vi.waitFor(() => {
			expect(uploadOrder).toEqual(["part1.m4a", "part2.mp3"]);
		});

		uploadDeferreds[1]?.resolve(uploadResp("m2", "part2.mp3", 2));
		await vi.waitFor(() => {
			expect(savedCount).toBe(2);
			expect(queue.getSnapshot().items).toHaveLength(0);
		});
	});

	it("Tầng 1 extractConcurrency = 1 kèm prefetch gối đầu & nhả reference File video gốc ngay sau tách", async () => {
		let savedCount = 0;
		let concurrentExtracts = 0;
		let maxConcurrentExtracts = 0;
		const extractOrder: string[] = [];
		const uploadOrder: string[] = [];

		const audio1Upload = deferred<ReturnType<typeof uploadResp>>();
		const vid2Extract = deferred<{
			ok: true;
			file: File;
			type: "audio/mp4";
			method: "demux";
		}>();
		const vid3Extract = deferred<{
			ok: true;
			file: File;
			type: "audio/mp4";
			method: "demux";
		}>();

		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => savedCount,
			extractAudio: vi.fn((file) => {
				extractOrder.push(file.name);
				concurrentExtracts += 1;
				maxConcurrentExtracts = Math.max(
					maxConcurrentExtracts,
					concurrentExtracts,
				);
				const target = file.name === "vid2.mp4" ? vid2Extract : vid3Extract;
				return target.promise.finally(() => {
					concurrentExtracts -= 1;
				});
			}),
			uploadFile: vi.fn(async (file) => {
				uploadOrder.push(file.name);
				if (file.name === "audio1.mp3") return audio1Upload.promise;
				return uploadResp(file.name, file.name, uploadOrder.length);
			}),
			onItemUploaded: () => {
				savedCount += 1;
			},
		});

		const audio1 = makeAudioFile("audio1.mp3");
		const vid2 = makeVideoFile("vid2.mp4");
		const vid3 = makeVideoFile("vid3.mp4");

		queue.enqueueFiles([audio1, vid2, vid3]);

		// Trong lúc audio1 đang upload, Tầng 1 đã prefetch tách vid2 (chưa tách vid3)
		expect(uploadOrder).toEqual(["audio1.mp3"]);
		expect(extractOrder).toEqual(["vid2.mp4"]);

		const vid2Audio = makeAudioFile("vid2.m4a", 500, 1, "audio/mp4");
		vid2Extract.resolve({
			ok: true,
			file: vid2Audio,
			type: "audio/mp4",
			method: "demux",
		});

		await vi.waitFor(() => {
			// Tách xong vid2 -> tự động prefetch vid3 ngay, đồng thời nhả sourceFile của vid2
			expect(extractOrder).toEqual(["vid2.mp4", "vid3.mp4"]);
		});
		const vid2Item = queue
			.getSnapshot()
			.items.find((it) => it.sourceName === "vid2.mp4");
		expect(vid2Item?.sourceFile).toBeNull();
		expect(vid2Item?.preparedFile).toBe(vid2Audio);

		const vid3Audio = makeAudioFile("vid3.m4a", 600, 1, "audio/mp4");
		vid3Extract.resolve({
			ok: true,
			file: vid3Audio,
			type: "audio/mp4",
			method: "demux",
		});
		audio1Upload.resolve(uploadResp("m1", "audio1.mp3", 1));

		await vi.waitFor(() => {
			expect(uploadOrder).toEqual(["audio1.mp3", "vid2.m4a", "vid3.m4a"]);
			expect(savedCount).toBe(3);
		});
		expect(maxConcurrentExtracts).toBe(1);
	});

	it("Partial Acceptance, khử trùng fingerprint & thẻ lỗi không chiếm slot", async () => {
		let savedCount = 8;
		const sessionFingerprints = new Set<string>();
		const uploadedNames: string[] = [];
		const notices: Array<{ tone: string; message: string }> = [];

		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => savedCount,
			getSessionUploadedFingerprints: () => sessionFingerprints,
			extractAudio: vi.fn(),
			uploadFile: vi.fn(async (file) => {
				uploadedNames.push(file.name);
				savedCount += 1;
				return uploadResp(`id-${savedCount}`, file.name, savedCount);
			}),
			onItemUploaded: (_res, meta) => {
				sessionFingerprints.add(meta.fingerprint);
			},
			onNotice: (n) => notices.push(n),
		});

		// Batch hỗn hợp tại 8/10:
		// p9 (hợp lệ), bad.pdf (sai định dạng), empty (0 byte), dup(p9), p10 (hợp lệ), p11 (dư > 10)
		const p9 = makeAudioFile("p9.mp3", 1000, 100);
		const p9Dup = makeAudioFile("p9.mp3", 1000, 100);
		const badPdf = new File(["pdf"], "bad.pdf", { type: "application/pdf" });
		const emptyMp3 = makeAudioFile("empty.mp3", 0, 100);
		const p10 = makeAudioFile("p10.mp3", 2000, 200);
		const p11 = makeAudioFile("p11.mp3", 3000, 300);

		const res = queue.enqueueFiles([p9, badPdf, emptyMp3, p9Dup, p10, p11]);
		expect(res.acceptedCount).toBe(2);
		expect(res.invalidCount).toBe(2);
		expect(res.duplicateCount).toBe(1);
		expect(res.overflowCount).toBe(1);
		expect(res.notice?.tone).toBe("warn");
		expect(res.notice?.message).toContain("p11.mp3");
		expect(res.notice?.message).toContain("file trùng");

		await vi.waitFor(() => {
			expect(uploadedNames).toEqual(["p9.mp3", "p10.mp3"]);
		});
		expect(savedCount).toBe(10);
		// Thẻ lỗi giữ lại để người dùng thấy, không chiếm slot khi đánh giá remainingSlots
		expect(queue.getSnapshot().errorCount).toBe(2);
		expect(queue.getRemainingSlots()).toBe(0);

		// Chọn thêm khi đã đủ 10/10 → từ chối với destructive notice
		const extraRes = queue.enqueueFiles([makeAudioFile("extra.mp3")]);
		expect(extraRes.limitReachedBeforePick).toBe(true);
		expect(extraRes.notice?.tone).toBe("destructive");
	});

	it("cho phép 2 file trùng tên nếu khác size hoặc lastModified; 1 file lỗi duy nhất ở 0/10 hiện gọn qua notice", () => {
		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => 0,
			extractAudio: vi.fn(),
			uploadFile: vi.fn(
				() => new Promise<ReturnType<typeof uploadResp>>(() => {}),
			),
		});

		const badOnly = new File(["pdf"], "not-audio.pdf", {
			type: "application/pdf",
		});
		const singleBad = queue.enqueueFiles([badOnly]);
		expect(singleBad.acceptedCount).toBe(0);
		expect(singleBad.notice?.tone).toBe("destructive");
		expect(queue.getSnapshot().items).toHaveLength(0);

		const sameName1 = makeAudioFile(
			"New Recording.m4a",
			1024,
			1_000,
			"audio/mp4",
		);
		const sameName2 = makeAudioFile(
			"New Recording.m4a",
			2048,
			1_000,
			"audio/mp4",
		);
		const sameName3 = makeAudioFile(
			"New Recording.m4a",
			1024,
			2_000,
			"audio/mp4",
		);

		const batchRes = queue.enqueueFiles([sameName1, sameName2, sameName3]);
		expect(batchRes.acceptedCount).toBe(3);
		expect(batchRes.duplicateCount).toBe(0);
	});

	it("cô lập lỗi từng file & retry video đã tách KHÔNG tách lại; kiểm tra giới hạn 50 MB / 200 MB", async () => {
		let savedCount = 0;
		const extractMock = vi.fn(async () => ({
			ok: true as const,
			file: makeAudioFile("clip.m4a", 512, 1, "audio/mp4"),
			type: "audio/mp4" as const,
			method: "demux" as const,
		}));
		let failFirstVideoUpload = true;
		const uploadNames: string[] = [];

		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => savedCount,
			extractAudio: extractMock,
			uploadFile: vi.fn(async (file) => {
				uploadNames.push(file.name);
				if (file.name === "clip.m4a" && failFirstVideoUpload) {
					failFirstVideoUpload = false;
					throw new HttpError(0, "network");
				}
				savedCount += 1;
				return uploadResp(`id-${savedCount}`, file.name, savedCount);
			}),
		});

		const video = makeVideoFile("clip.mp4", SPEAKING_VIDEO_INPUT_MAX_BYTES);
		const validAudio = makeAudioFile("next.mp3", SPEAKING_AUDIO_MAX_BYTES);
		queue.enqueueFiles([video, validAudio]);

		await vi.waitFor(() => {
			expect(uploadNames).toEqual(["clip.m4a", "next.mp3"]);
		});
		// Lỗi ở item #1 không chặn item #2
		expect(savedCount).toBe(1);
		const errorItem = queue
			.getSnapshot()
			.items.find((it) => it.status === "error");
		expect(errorItem?.retryable).toBe(true);
		expect(errorItem?.preparedFile?.name).toBe("clip.m4a");
		// Thẻ error không chiếm slot -> còn 10 - 1 = 9 slot
		expect(queue.getRemainingSlots()).toBe(9);

		// Retry không gọi lại extractAudio
		expect(queue.retryItem(errorItem!.id)).toBe(true);
		await vi.waitFor(() => {
			expect(savedCount).toBe(2);
		});
		expect(extractMock).toHaveBeenCalledTimes(1);
		expect(uploadNames).toEqual(["clip.m4a", "next.mp3", "clip.m4a"]);
	});

	it("cancelItem hủy item đang chạy và tự đẩy item kế tiếp; 401/409 ATTEMPT_SUBMITTED halt toàn bộ đúng 1 lần", async () => {
		let savedCount = 0;
		const onAuthError = vi.fn();
		const onAlreadySubmitted = vi.fn();
		const uploadNames: string[] = [];

		const queueCancel = new SpeakingUploadQueueManager({
			getSavedCount: () => savedCount,
			extractAudio: vi.fn(),
			uploadFile: vi.fn((file, _type, opts) => {
				uploadNames.push(file.name);
				if (file.name === "first.mp3") {
					return new Promise<ReturnType<typeof uploadResp>>((_res, rej) => {
						opts?.signal?.addEventListener("abort", () =>
							rej(new DOMException("Aborted", "AbortError")),
						);
					});
				}
				savedCount += 1;
				return Promise.resolve(uploadResp("m2", file.name, 2));
			}),
		});

		const { enqueuedIds } = queueCancel.enqueueFiles([
			makeAudioFile("first.mp3"),
			makeAudioFile("second.mp3"),
		]);
		await vi.waitFor(() => {
			expect(uploadNames).toEqual(["first.mp3"]);
		});
		queueCancel.cancelItem(enqueuedIds[0]!);
		await vi.waitFor(() => {
			expect(uploadNames).toEqual(["first.mp3", "second.mp3"]);
			expect(savedCount).toBe(1);
		});

		// 401 halt
		const queue401 = new SpeakingUploadQueueManager({
			getSavedCount: () => 0,
			extractAudio: vi.fn(),
			uploadFile: vi.fn(async () => {
				throw new HttpError(401, "unauthorized");
			}),
			onAuthError,
		});
		queue401.enqueueFiles([makeAudioFile("a.mp3"), makeAudioFile("b.mp3")]);
		await vi.waitFor(() => {
			expect(onAuthError).toHaveBeenCalledTimes(1);
		});
		expect(queue401.getSnapshot().items).toHaveLength(0);

		// 409 ATTEMPT_SUBMITTED halt
		const queueSubmitted = new SpeakingUploadQueueManager({
			getSavedCount: () => 0,
			extractAudio: vi.fn(),
			uploadFile: vi.fn(async () => {
				throw new HttpError(409, "submitted", { code: "ATTEMPT_SUBMITTED" });
			}),
			onAlreadySubmitted,
		});
		queueSubmitted.enqueueFiles([
			makeAudioFile("a.mp3"),
			makeAudioFile("b.mp3"),
		]);
		await vi.waitFor(() => {
			expect(onAlreadySubmitted).toHaveBeenCalledTimes(1);
		});
		expect(queueSubmitted.getSnapshot().items).toHaveLength(0);
	});

	it("409 MEDIA_LIMIT_EXCEEDED xóa head, hủy các item đang chờ/đang tách phía sau, không giữ dòng error & trigger refetch", async () => {
		const onRefetch = vi.fn();
		const onNotice = vi.fn();
		const uploadNames: string[] = [];

		const queue = new SpeakingUploadQueueManager({
			getSavedCount: () => 8,
			extractAudio: vi.fn(
				(_file: File, _mime: string, opts?: { signal?: AbortSignal }) =>
					new Promise<{
						ok: false;
						code: "aborted";
						message: string;
						retryable: false;
					}>((resolve) => {
						opts?.signal?.addEventListener("abort", () => {
							resolve({
								ok: false,
								code: "aborted",
								message: "",
								retryable: false,
							});
						});
					}),
			),
			uploadFile: vi.fn(async (file) => {
				uploadNames.push(file.name);
				throw new HttpError(409, "media limit exceeded", {
					code: "MEDIA_LIMIT_EXCEEDED",
				});
			}),
			onRefetch,
			onNotice,
		});

		queue.enqueueFiles([
			makeAudioFile("slot9.mp3"),
			makeVideoFile("slot10.mp4"),
		]);

		await vi.waitFor(() => {
			expect(onRefetch).toHaveBeenCalledTimes(1);
		});
		expect(uploadNames).toEqual(["slot9.mp3"]);
		const snap = queue.getSnapshot();
		expect(snap.items).toHaveLength(0);
		expect(snap.errorCount).toBe(0);
		expect(snap.inFlightCount).toBe(0);
		expect(snap.busy).toBe(false);
		expect(onNotice).toHaveBeenCalledTimes(1);
		expect(onNotice).toHaveBeenCalledWith(
			expect.objectContaining({
				tone: "destructive",
				message: expect.stringContaining("10 file"),
			}),
		);
	});
});
