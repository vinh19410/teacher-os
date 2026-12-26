// @vitest-environment jsdom
import type { GradingFeedbackAudio } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";
import { fetchStudentFeedbackAudioObjectUrl } from "@/lib/repos/quiz";
import {
	clearActiveStudentOrgId,
	setActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { FeedbackAudioPlayer } from "./feedback-audio-player";

const AUDIO: GradingFeedbackAudio = {
	type: "audio/mp4",
	size: 32_768,
	durationSec: 84,
	uploadedAt: "2026-12-16T10:00:00.000Z",
};

beforeEach(() => {
	clearActiveStudentOrgId();
	vi.spyOn(URL, "createObjectURL").mockReturnValue(
		"blob:https://student.local/fb-1",
	);
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
	clearActiveStudentOrgId();
	cleanup();
	vi.restoreAllMocks();
});

describe("FeedbackAudioPlayer", () => {
	it("chuyển 5 trạng thái idle -> loading -> ready, load_error + retry, và playback_error + link tải", async () => {
		const deferred1 = Promise.withResolvers<string>();
		const fetchAudioUrl = vi
			.fn()
			.mockRejectedValueOnce(new HttpError(500, "network fail"))
			.mockReturnValueOnce(deferred1.promise);

		render(
			<FeedbackAudioPlayer
				attemptId="att-1"
				audio={AUDIO}
				fetchAudioUrl={fetchAudioUrl}
			/>,
		);

		const container = screen.getByTestId("student-audio-feedback-player");
		expect(container.getAttribute("data-state")).toBe("idle");
		expect(
			screen.getByTestId("student-audio-feedback-duration").textContent,
		).toBe("Thời lượng 01:24");

		// Bấm nghe lần 1 -> load_error
		await act(async () => {
			fireEvent.click(screen.getByTestId("student-audio-feedback-play-btn"));
			await Promise.resolve();
		});
		expect(container.getAttribute("data-state")).toBe("load_error");
		expect(screen.getByRole("alert").textContent).toContain(
			"Không tải được bản ghi âm nhận xét",
		);

		// Bấm Thử tải lại -> loading -> ready
		fireEvent.click(screen.getByTestId("student-audio-feedback-retry-btn"));
		expect(container.getAttribute("data-state")).toBe("loading");

		await act(async () => {
			deferred1.resolve("blob:https://student.local/fb-ready");
			await Promise.resolve();
		});
		expect(container.getAttribute("data-state")).toBe("ready");
		const audioEl = screen.getByTestId(
			"student-audio-feedback-audio",
		) as HTMLAudioElement;
		expect(audioEl.src).toBe("blob:https://student.local/fb-ready");

		// Lỗi giải mã codec -> playback_error + link tải đúng đuôi .m4a từ audio/mp4
		fireEvent.error(audioEl);
		expect(container.getAttribute("data-state")).toBe("playback_error");
		const downloadLink = screen.getByTestId(
			"student-audio-feedback-download-link",
		) as HTMLAnchorElement;
		expect(downloadLink.getAttribute("download")).toBe(
			"nhan-xet-giao-vien.m4a",
		);
	});

	it("tạm dừng <audio> khác đang phát (pauseOtherMediaElements) và gọi onPlayStart (AC-23)", async () => {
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

		const onPlayStart = vi.fn();
		const fetchAudioUrl = vi.fn(
			async () => "blob:https://student.local/fb-play",
		);

		render(
			<FeedbackAudioPlayer
				attemptId="att-speak"
				audio={AUDIO}
				onPlayStart={onPlayStart}
				fetchAudioUrl={fetchAudioUrl}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByTestId("student-audio-feedback-play-btn"));
			await Promise.resolve();
		});

		const audioEl = screen.getByTestId("student-audio-feedback-audio");
		fireEvent.play(audioEl);
		expect(pauseSpy).toHaveBeenCalled();
		expect(onPlayStart).toHaveBeenCalled();
		otherAudio.remove();
	});

	it("huỷ AbortController khi unmount đang tải và revoke ObjectURL khi đổi bài hoặc unmount", async () => {
		let capturedSignal: AbortSignal | undefined;
		const neverResolves = new Promise<string>(() => {});
		const fetchPending = vi.fn((_id: string, signal?: AbortSignal) => {
			capturedSignal = signal;
			return neverResolves;
		});

		const { unmount } = render(
			<FeedbackAudioPlayer
				attemptId="att-abort"
				audio={AUDIO}
				fetchAudioUrl={fetchPending}
			/>,
		);
		fireEvent.click(screen.getByTestId("student-audio-feedback-play-btn"));
		expect(capturedSignal?.aborted).toBe(false);
		unmount();
		expect(capturedSignal?.aborted).toBe(true);

		// Revoke khi đổi key/prop và unmount
		const fetchOk = vi.fn(async () => "blob:https://student.local/fb-clean");
		const view = render(
			<FeedbackAudioPlayer
				attemptId="att-clean"
				audio={AUDIO}
				fetchAudioUrl={fetchOk}
			/>,
		);
		await act(async () => {
			fireEvent.click(screen.getByTestId("student-audio-feedback-play-btn"));
			await Promise.resolve();
		});
		view.rerender(
			<FeedbackAudioPlayer
				attemptId="att-clean"
				audio={{ ...AUDIO, uploadedAt: "2026-12-16T11:00:00.000Z" }}
				fetchAudioUrl={fetchOk}
			/>,
		);
		expect(URL.revokeObjectURL).toHaveBeenCalledWith(
			"blob:https://student.local/fb-clean",
		);
	});
});

describe("fetchStudentFeedbackAudioObjectUrl", () => {
	it("tự chữa 403 STUDENT_ORG_MISMATCH 1 lần và chặn Content-Type không phải audio", async () => {
		setActiveStudentOrgId("org-stale");
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ code: "STUDENT_ORG_MISMATCH" }), {
					status: 403,
					headers: { "Content-Type": "application/json" },
				}),
			)
			.mockResolvedValueOnce(
				new Response(new Uint8Array([1, 2, 3, 4]), {
					status: 200,
					headers: { "Content-Type": "audio/webm;codecs=opus" },
				}),
			)
			.mockResolvedValueOnce(
				new Response("<html>bad</html>", {
					status: 200,
					headers: { "Content-Type": "text/html" },
				}),
			);

		const url = await fetchStudentFeedbackAudioObjectUrl("att-org");
		expect(url).toBe("blob:https://student.local/fb-1");
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({
			"x-student-org-id": "org-stale",
		});
		expect(fetchSpy.mock.calls[1]?.[1]?.headers).not.toHaveProperty(
			"x-student-org-id",
		);

		await expect(
			fetchStudentFeedbackAudioObjectUrl("att-html"),
		).rejects.toThrow("Unexpected feedback audio content type");
	});
});
