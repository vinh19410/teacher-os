// @vitest-environment jsdom
import {
	GRADING_FEEDBACK_AUDIO_ERROR_CODES,
	GRADING_FEEDBACK_AUDIO_MAX_BYTES,
	type GradingFeedbackAudio,
} from "@teacher-os/api/contracts";
import { setMaintenanceForTest } from "@teacher-os/ui/lib/testing/set-maintenance";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import { FeedbackAudioRecorder } from "./feedback-audio-recorder";

const BASE_AUDIO: GradingFeedbackAudio = {
	type: "audio/webm",
	size: 24_576,
	durationSec: 65,
	uploadedAt: "2026-12-16T10:00:00.000Z",
};

interface FakeRecorderHandle {
	instances: FakeMediaRecorder[];
	tracks: Array<{
		stop: ReturnType<typeof vi.fn>;
		addEventListener: ReturnType<typeof vi.fn>;
		removeEventListener: ReturnType<typeof vi.fn>;
		fireEnded: () => void;
	}>;
}

class FakeMediaRecorder {
	static isTypeSupported = vi.fn(
		(mime: string) => mime === "audio/webm;codecs=opus",
	);
	state: "inactive" | "recording" = "inactive";
	mimeType: string;
	ondataavailable: ((event: BlobEvent) => void) | null = null;
	onstop: (() => void) | null = null;
	nextBlob: Blob | null = null;

	constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
		this.mimeType = options?.mimeType ?? "audio/webm";
		currentHandle.instances.push(this);
	}

	start() {
		this.state = "recording";
	}

	stop() {
		if (this.state === "inactive") return;
		this.state = "inactive";
		const data =
			this.nextBlob ??
			new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4])], {
				type: this.mimeType,
			});
		this.ondataavailable?.({ data } as BlobEvent);
		this.onstop?.();
	}
}

let currentHandle: FakeRecorderHandle = { instances: [], tracks: [] };
let urlSeq = 0;

function installMediaMocks(opts?: {
	getUserMedia?: () => Promise<MediaStream>;
	disableMediaRecorder?: boolean;
}) {
	currentHandle = { instances: [], tracks: [] };
	const defaultGetUserMedia = vi.fn(async () => {
		const listeners = new Set<() => void>();
		const track = {
			stop: vi.fn(),
			addEventListener: vi.fn((event: string, fn: () => void) => {
				if (event === "ended") listeners.add(fn);
			}),
			removeEventListener: vi.fn((event: string, fn: () => void) => {
				if (event === "ended") listeners.delete(fn);
			}),
			fireEnded: () => {
				for (const fn of listeners) fn();
			},
		};
		currentHandle.tracks.push(track);
		return {
			getTracks: () => [track],
		} as unknown as MediaStream;
	});

	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: opts?.disableMediaRecorder
			? undefined
			: { getUserMedia: opts?.getUserMedia ?? defaultGetUserMedia },
	});
	Object.defineProperty(window, "MediaRecorder", {
		configurable: true,
		value: opts?.disableMediaRecorder ? undefined : FakeMediaRecorder,
	});
}

beforeEach(() => {
	urlSeq = 0;
	vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
		urlSeq += 1;
		return `blob:https://teacher.local/rec-${urlSeq}`;
	});
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
	installMediaMocks();
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
	vi.restoreAllMocks();
});

describe("FeedbackAudioRecorder", () => {
	test("idle -> requesting_mic -> recording -> uploading -> ready và dừng track + phát lại localUrl", async () => {
		vi.useFakeTimers();
		const deferred = Promise.withResolvers<void>();
		const onUpload = vi.fn(() => deferred.promise);

		const { rerender } = render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("idle");

		// Tạo <audio> giả đang phát trên trang để kiểm tra AC-08 pauseOtherMediaElements
		const otherAudio = document.createElement("audio");
		let otherPaused = false;
		Object.defineProperty(otherAudio, "paused", {
			configurable: true,
			get: () => otherPaused,
		});
		const pauseSpy = vi.fn(() => {
			otherPaused = true;
		});
		otherAudio.pause = pauseSpy;
		document.body.appendChild(otherAudio);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});

		expect(pauseSpy).toHaveBeenCalledTimes(1);
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("recording");
		expect(screen.getByTestId("audio-feedback-timer").textContent).toBe(
			"00:00 / 05:00",
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(2_000);
		});
		expect(screen.getByTestId("audio-feedback-timer").textContent).toBe(
			"00:02 / 05:00",
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(currentHandle.tracks[0]?.stop).toHaveBeenCalledTimes(1);
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("uploading");
		expect(onUpload).toHaveBeenCalledTimes(1);

		await act(async () => {
			deferred.resolve();
			await Promise.resolve();
		});

		rerender(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				syncState="draft"
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("ready");
		expect(
			screen
				.getByTestId("audio-feedback-status-badge")
				.getAttribute("data-sync"),
		).toBe("draft");
		expect(
			screen.getByTestId("audio-feedback-status-badge").textContent,
		).toContain("Nháp · Chưa gửi học viên");
		expect(screen.getByTestId("audio-feedback-duration").textContent).toBe(
			"01:05 · 24 KB",
		);
		expect(
			(screen.getByTestId("audio-feedback-player") as HTMLAudioElement).src,
		).toBe("blob:https://teacher.local/rec-1");
		otherAudio.remove();
	});

	test("cảnh báo 30s cuối (04:30) và tự dừng ở 05:00 vẫn giữ trọn bản ghi (AC-03)", async () => {
		vi.useFakeTimers();
		const onUpload = vi.fn(async () => {});

		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});

		await act(async () => {
			await vi.advanceTimersByTimeAsync(270_000);
		});
		expect(screen.getByTestId("audio-feedback-limit-warning")).toBeTruthy();

		await act(async () => {
			await vi.advanceTimersByTimeAsync(30_000);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(onUpload).toHaveBeenCalledWith(
			expect.objectContaining({ durationSec: 300 }),
			expect.any(Object),
		);
		expect(currentHandle.tracks[0]?.stop).toHaveBeenCalled();
	});

	test("bảo trì thì dừng thu và giữ lại đoạn đã ghi để tải lên sau", async () => {
		vi.useFakeTimers();
		const onUpload = vi.fn(async () => {
			throw new HttpError(503, "maintenance");
		});
		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});
		await act(() => vi.advanceTimersByTimeAsync(3_000));
		try {
			await act(async () => {
				await setMaintenanceForTest(true);
				await vi.advanceTimersByTimeAsync(0);
			});
			expect(currentHandle.tracks[0]?.stop).toHaveBeenCalled();
			expect(onUpload).toHaveBeenCalledTimes(1);
			expect(
				screen
					.getByTestId("audio-feedback-recorder")
					.getAttribute("data-state"),
			).toBe("upload_error");
		} finally {
			await act(() => setMaintenanceForTest(false));
		}
	});

	test("chặn bản ghi < 1 giây không gọi upload và giữ nguyên bản ghi cũ (AC-04, AC-06)", async () => {
		vi.useFakeTimers();
		const onUpload = vi.fn(async () => {});

		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				syncState="draft"
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-re-record-btn"));
			await Promise.resolve();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(250);
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
		});

		expect(onUpload).not.toHaveBeenCalled();
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("ready");
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("too_short");
	});

	test("chặn file vượt 15 MB ở client trước khi upload", async () => {
		vi.useFakeTimers();
		const onUpload = vi.fn(async () => {});

		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});
		const oversized = new Blob(
			[new Uint8Array(GRADING_FEEDBACK_AUDIO_MAX_BYTES + 1)],
			{ type: "audio/webm" },
		);
		if (currentHandle.instances[0]) {
			currentHandle.instances[0].nextBlob = oversized;
		}

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
		});

		expect(onUpload).not.toHaveBeenCalled();
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("file_too_large");
	});

	test("huỷ tải lên hoặc lỗi upload giữ bản ghi cục bộ để nghe lại, thử lại hoặc huỷ về bản cũ (EC-04)", async () => {
		vi.useFakeTimers();
		const uploadPromises: Array<{ signal: AbortSignal }> = [];
		const onUpload = vi
			.fn()
			.mockImplementationOnce(
				(_input, opts: { signal: AbortSignal }) =>
					new Promise<void>((_res, rej) => {
						uploadPromises.push(opts);
						opts.signal.addEventListener("abort", () =>
							rej(new DOMException("Aborted", "AbortError")),
						);
					}),
			)
			.mockRejectedValueOnce(new HttpError(500, "Server error"))
			.mockResolvedValueOnce(undefined);

		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				syncState="draft"
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-re-record-btn"));
			await Promise.resolve();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("uploading");

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-upload-cancel-btn"));
			await Promise.resolve();
		});
		expect(uploadPromises[0]?.signal.aborted).toBe(true);
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("upload_error");
		// Vẫn nghe được bản ghi tạm cục bộ
		expect(screen.getByLabelText("Bản ghi âm tạm chưa tải lên")).toBeTruthy();

		// Bấm Thử tải lại -> lỗi 500 -> vẫn ở upload_error và giữ bản ghi
		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-retry-upload-btn"));
			await Promise.resolve();
		});
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("upload_error");

		// Huỷ bản ghi này -> revoke URL tạm và trả về bản cũ (ready)
		fireEvent.click(screen.getByTestId("audio-feedback-discard-btn"));
		expect(URL.revokeObjectURL).toHaveBeenCalledWith(
			"blob:https://teacher.local/rec-1",
		);
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("ready");
	});

	test("lỗi 413 từ server hiển thị file_too_large không retryable", async () => {
		vi.useFakeTimers();
		const onUpload = vi.fn(async () => {
			throw new HttpError(413, "too large", {
				code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE,
			});
		});

		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={onUpload}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("upload_error");
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("file_too_large");
		expect(screen.queryByTestId("audio-feedback-retry-upload-btn")).toBeNull();
	});

	test("bấm Ghi lại rồi Huỷ giữ nguyên bản ghi cũ (AC-06)", async () => {
		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				syncState="draft"
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-re-record-btn"));
			await Promise.resolve();
		});
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("recording");

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-cancel-btn"));
			await Promise.resolve();
		});
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("ready");
		expect(currentHandle.tracks[0]?.stop).toHaveBeenCalledTimes(1);
	});

	test("ready tải phát 1 chạm khi chưa có localUrl, xác nhận xoá inline hỗ trợ Escape và xoá lỗi giữ card", async () => {
		const onFetchAudioUrl = vi.fn(
			async () => "blob:https://teacher.local/fetched-1",
		);
		const onDelete = vi
			.fn()
			.mockRejectedValueOnce(new HttpError(500, "delete err"))
			.mockResolvedValueOnce(undefined);

		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				syncState="draft"
				onUpload={vi.fn()}
				onDelete={onDelete}
				onFetchAudioUrl={onFetchAudioUrl}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-play-btn"));
			await Promise.resolve();
		});
		expect(onFetchAudioUrl).toHaveBeenCalledTimes(1);
		expect(
			(screen.getByTestId("audio-feedback-player") as HTMLAudioElement).src,
		).toBe("blob:https://teacher.local/fetched-1");

		// Mở xác nhận xoá -> Escape đóng xác nhận
		fireEvent.click(screen.getByTestId("audio-feedback-delete-btn"));
		expect(screen.getByTestId("audio-feedback-delete-confirm")).toBeTruthy();
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("audio-feedback-delete-confirm")).toBeNull();

		// Mở lại và bấm Xoá bản ghi -> lỗi lần 1 -> hiện delete_failed nhưng giữ card ready
		fireEvent.click(screen.getByTestId("audio-feedback-delete-btn"));
		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-delete-confirm-btn"));
			await Promise.resolve();
		});
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("delete_failed");

		// Thử lại thành công
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
			await Promise.resolve();
		});
		expect(onDelete).toHaveBeenCalledTimes(2);
	});

	test("pending_delete hiển thị thông báo chờ Cập nhật điểm và nút Hoàn tác", () => {
		const onUndo = vi.fn();
		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				isPublished={true}
				hasPublishedPrevious={true}
				pendingDelete={true}
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onUndo={onUndo}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("pending_delete");
		expect(screen.getByTestId("audio-feedback-pending-delete")).toBeTruthy();
		fireEvent.click(screen.getByTestId("audio-feedback-undo-btn"));
		expect(onUndo).toHaveBeenCalledTimes(1);
	});

	test("xử lý permission_denied, not_found, mic_interrupted và unsupported + in-app browser", async () => {
		const err = (name: string) => {
			const e = new Error(name);
			e.name = name;
			return e;
		};
		installMediaMocks({
			getUserMedia: vi
				.fn()
				.mockRejectedValueOnce(err("NotAllowedError"))
				.mockRejectedValueOnce(err("NotFoundError")),
		});

		const { unmount } = render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("permission_denied");

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
			await Promise.resolve();
		});
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("not_found");
		unmount();

		// Track ended giữa chừng -> mic_interrupted
		installMediaMocks();
		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});
		act(() => {
			currentHandle.tracks[0]?.fireEnded();
		});
		expect(
			screen
				.getByTestId("audio-feedback-error")
				.getAttribute("data-error-kind"),
		).toBe("mic_interrupted");
		cleanup();

		// Unsupported browser + WebView
		installMediaMocks({ disableMediaRecorder: true });
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 Zalo/24.1 FBAN/FBIOS",
		);
		render(
			<FeedbackAudioRecorder
				audio={null}
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("unsupported");
		expect(screen.getByText(/Mở bằng Safari \/ Chrome/)).toBeTruthy();
	});

	test("readOnly (TA trên bài đã chốt) ẩn nút ghi/xoá và cleanup không revoke externalLocalUrl", () => {
		const { unmount } = render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				isPublished={true}
				syncState="published"
				readOnly={true}
				externalLocalUrl="blob:https://teacher.local/external-1"
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);

		expect(screen.queryByTestId("audio-feedback-re-record-btn")).toBeNull();
		expect(screen.queryByTestId("audio-feedback-delete-btn")).toBeNull();
		expect(screen.getByText("Bài đã chốt điểm — chế độ chỉ xem.")).toBeTruthy();

		unmount();
		expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(
			"blob:https://teacher.local/external-1",
		);

		render(
			<FeedbackAudioRecorder
				audio={null}
				isPublished={true}
				readOnly={true}
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		expect(
			screen.getByText("Bài đã chốt điểm — không có nhận xét ghi âm."),
		).toBeTruthy();
	});

	test("hiển thị đúng microcopy xác nhận xoá cho nháp, staged mới (chưa có bản cũ), và bản đã gửi (P2-3)", () => {
		// 1. Pre-publish draft
		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				isPublished={false}
				syncState="draft"
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		fireEvent.click(screen.getByTestId("audio-feedback-delete-btn"));
		expect(
			screen.getByTestId("audio-feedback-delete-confirm").textContent,
		).toContain("Xoá bản ghi âm nhận xét nháp này?");
		cleanup();

		// 2. Post-publish staged new audio without previous published audio
		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				isPublished={true}
				hasPublishedPrevious={false}
				syncState="staged"
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		fireEvent.click(screen.getByTestId("audio-feedback-delete-btn"));
		const stagedConfirmText = screen.getByTestId(
			"audio-feedback-delete-confirm",
		).textContent;
		expect(stagedConfirmText).toContain("Xoá bản ghi âm chưa lưu này?");
		expect(stagedConfirmText).not.toContain("Đánh dấu gỡ");
		cleanup();

		// 3. Post-publish with existing published audio
		render(
			<FeedbackAudioRecorder
				audio={BASE_AUDIO}
				isPublished={true}
				hasPublishedPrevious={true}
				syncState="published"
				onUpload={vi.fn()}
				onDelete={vi.fn()}
				onFetchAudioUrl={vi.fn()}
			/>,
		);
		fireEvent.click(screen.getByTestId("audio-feedback-delete-btn"));
		expect(
			screen.getByTestId("audio-feedback-delete-confirm").textContent,
		).toContain(
			"Đánh dấu gỡ bản ghi âm này? Bản ghi sẽ bị xoá khỏi kết quả học viên sau khi bạn bấm “Cập nhật điểm”.",
		);
	});
});
