// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	QuizAttemptMedia,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import { QuizSpeakingFooter } from "@teacher-os/ui/components/quiz/quiz-speaking-footer";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	SpeakingSubmissionPanel,
	SpeakingSubmissionView,
} from "@/components/quiz/speaking-submission-panel";
import type { SpeakingUploadState } from "@/components/quiz/speaking-upload-state";
import { HttpError } from "@/lib/query-client";
import { quizDetailQueryOptions } from "@/lib/repos/quiz";

const extractAudioFileFromVideoMock = vi.fn();
const uploadQuizMediaMock = vi.fn();

vi.mock("@/lib/speaking-video-audio-extractor", () => ({
	extractAudioFileFromVideo: (...args: unknown[]) =>
		extractAudioFileFromVideoMock(...args),
}));

vi.mock("@/lib/repos/quiz", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/quiz")>();
	return {
		...actual,
		uploadQuizMedia: (...args: unknown[]) => uploadQuizMediaMock(...args),
	};
});

afterEach(() => {
	cleanup();
});

const noop = () => undefined;
const file = new File([new Uint8Array(1024)], "part2.m4a", {
	type: "audio/mp4",
});
const media: QuizAttemptMedia = {
	name: "part2.m4a",
	type: "audio/mp4",
	size: 13_002_342,
	uploadedAt: "2026-10-02T05:40:00.000Z",
};

function renderView(
	state: SpeakingUploadState,
	overrides: {
		media?: QuizAttemptMedia | null;
		notice?: string | null;
		extractedFrom?: { name: string; size: number } | null;
	} = {},
) {
	return renderToStaticMarkup(
		<SpeakingSubmissionView
			attemptId="attempt-1"
			media={overrides.media ?? null}
			state={state}
			notice={overrides.notice ?? null}
			localUrl={null}
			extractedFrom={overrides.extractedFrom ?? null}
			disabled={false}
			onFile={noop}
			onReject={noop}
			onCancel={noop}
			onRetry={noop}
			onPickOther={noop}
			onReplace={noop}
			onDelete={noop}
		/>,
	);
}

describe("SpeakingSubmissionView — các trạng thái panel nộp bài", () => {
	it("chưa có file: dropzone kéo-thả có nhãn bàn phím và hướng dẫn 25 MB audio / 200 MB video", () => {
		const html = renderView({ kind: "idle" });
		expect(html).toContain("Bài nói của bạn");
		expect(html).toContain('role="button"');
		expect(html).toContain('aria-label="Kéo thả file vào đây hoặc chọn file"');
		expect(html).toContain(
			"Âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại (tối đa 200 MB)",
		);
		expect(html).toContain("chỉ tách phần âm thanh (tối đa 25 MB)");
		expect(html).not.toContain("50 MB");
		expect(html).not.toContain("720p");
	});

	it("đang tách âm thanh từ video (extracting): indeterminate không gắn aria-valuenow, determinate hiện %, track bg-muted & nút Hủy", () => {
		const videoFile = new File([new Uint8Array(2048)], "speaking-clip.mov", {
			type: "video/quicktime",
		});
		const indeterminateHtml = renderView({
			kind: "extracting",
			file: videoFile,
			type: "video/quicktime",
			progress: null,
		});
		expect(indeterminateHtml).toContain(
			'data-testid="speaking-upload-attachment"',
		);
		expect(indeterminateHtml).toContain('data-upload-stage="extracting"');
		expect(indeterminateHtml).toContain("speaking-clip.mov");
		expect(indeterminateHtml).toContain("Đang tách âm thanh từ video…");
		expect(indeterminateHtml).not.toContain("aria-valuenow");
		expect(indeterminateHtml).toContain("bg-muted");
		expect(indeterminateHtml).not.toContain("bg-line");
		expect(indeterminateHtml).toContain('data-testid="speaking-cancel-btn"');

		const determinateHtml = renderView({
			kind: "extracting",
			file: videoFile,
			type: "video/quicktime",
			progress: 0.42,
		});
		expect(determinateHtml).toContain('aria-valuenow="42"');
		expect(determinateHtml).toContain("Đang tách âm thanh từ video… (42%)");
	});

	it("đang tải: tiến trình % với bg-muted và nút Hủy", () => {
		const html = renderView({
			kind: "uploading",
			file,
			type: "audio/mp4",
			progress: 0.5,
		});
		expect(html).toContain('role="progressbar"');
		expect(html).toContain('aria-valuenow="50"');
		expect(html).toContain("50% đã tải");
		expect(html).toContain("bg-muted");
		expect(html).not.toContain("bg-line");
		expect(html).toContain("Hủy");
	});

	it("byte cuối đã gửi: đang xử lý, không còn nút Hủy", () => {
		const html = renderView({ kind: "processing", file, type: "audio/mp4" });
		expect(html).toContain("Đang xử lý…");
		expect(html).not.toContain(">Hủy<");
	});

	it("lỗi mạng: thông điệp + Thử lại + Chọn file khác", () => {
		const html = renderView({
			kind: "error",
			file,
			type: "audio/mp4",
			message: "Không tải lên được — kiểm tra kết nối.",
			retryable: true,
		});
		expect(html).toContain('data-testid="speaking-upload-error"');
		expect(html).toContain('data-retryable="true"');
		expect(html).toContain("Không tải lên được — kiểm tra kết nối.");
		expect(html).toContain("Thử lại");
		expect(html).toContain("Chọn file khác");
	});

	it("lỗi không thử lại được (413 / lỗi tách video): chỉ còn Chọn file khác và text-destructive", () => {
		const msg =
			"File âm thanh vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.";
		const html = renderView({
			kind: "error",
			file,
			type: "audio/mp4",
			message: msg,
			retryable: false,
		});
		expect(html).toContain('data-retryable="false"');
		expect(html).toContain(msg);
		expect(html).toContain("whitespace-normal break-words text-destructive");
		expect(html).not.toContain("Thử lại");
		expect(html).toContain("Chọn file khác");
	});

	it("thay file lỗi: file đã lưu vẫn hiện để học viên thấy thứ sẽ nộp", () => {
		const msg =
			"File âm thanh vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.";
		const html = renderView(
			{
				kind: "error",
				file,
				type: "audio/mp4",
				message: msg,
				retryable: false,
			},
			{ media: { ...media, name: "saved.m4a" } },
		);
		expect(html).toContain(msg);
		expect(html).toContain("saved.m4a");
		expect(html).toContain("Thay file");
	});

	it("đã có file + speaking-extracted-hint khi tách từ video", () => {
		const html = renderView(
			{ kind: "idle" },
			{
				media,
				extractedFrom: { name: "clip.mp4", size: 42 * 1024 * 1024 },
			},
		);
		expect(html).toContain("part2.m4a");
		expect(html).toContain("12,4 MB");
		expect(html).toContain("Đã tải lên");
		expect(html).toContain("Thay file");
		expect(html).toContain("Xoá");
		expect(html).toContain("Nghe lại bài nói");
		expect(html).toContain('data-testid="speaking-extracted-hint"');
		expect(html).toContain("42 MB → 12,4 MB");
		expect(html).not.toContain('aria-label="Kéo thả file');
	});

	it("video đã tải: nút Xem lại", () => {
		const html = renderView(
			{ kind: "idle" },
			{ media: { ...media, name: "clip.mov", type: "video/quicktime" } },
		);
		expect(html).toContain("Xem lại bài nói");
	});

	it("thông báo từ chối hiện ở hộp alert DS v2 (bg-destructive-soft), file cũ vẫn giữ", () => {
		const html = renderView(
			{ kind: "idle" },
			{ media, notice: "Định dạng không hỗ trợ." },
		);
		expect(html).toContain('role="alert"');
		expect(html).toContain("bg-destructive-soft");
		expect(html).toContain("Định dạng không hỗ trợ.");
		expect(html).toContain("part2.m4a");
	});
});

describe("SpeakingSubmissionPanel — luồng tách audio client & retry/cancel", () => {
	beforeEach(() => {
		extractAudioFileFromVideoMock.mockReset();
		uploadQuizMediaMock.mockReset();
		if (typeof URL.createObjectURL !== "function") {
			URL.createObjectURL = vi.fn(() => "blob:mock-audio");
		}
		if (typeof URL.revokeObjectURL !== "function") {
			URL.revokeObjectURL = vi.fn();
		}
	});

	function createPanelQc() {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const source = { kind: "assignment", id: "ca-1" } as const;
		const detail: StudentQuizDetail = {
			assignmentId: "ca-1",
			title: "Speaking",
			due: "2099-01-01",
			skill: "speaking",
			part: "part2",
			type: "cue",
			band: "6.5",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [],
			attempt: {
				id: "att-1",
				status: "in_progress",
				answers: {},
				media: null,
			},
		};
		qc.setQueryData(quizDetailQueryOptions(source).queryKey, detail);
		return { qc, source };
	}

	it("chọn clip.mp4 → tách audio trước upload → PUT chỉ nhận clip.m4a (audio/mp4); lỗi mạng bấm Thử lại không tách lại", async () => {
		const { qc, source } = createPanelQc();
		const extractedFile = new File([new Uint8Array(512)], "clip.m4a", {
			type: "audio/mp4",
		});
		extractAudioFileFromVideoMock.mockResolvedValue({
			ok: true,
			file: extractedFile,
			type: "audio/mp4",
			method: "demux",
		});
		uploadQuizMediaMock
			.mockRejectedValueOnce(new HttpError(0, "network down"))
			.mockResolvedValueOnce({
				name: "clip.m4a",
				type: "audio/mp4",
				size: 512,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			});

		const onUploadingChange = vi.fn();
		render(
			<QueryClientProvider client={qc}>
				<SpeakingSubmissionPanel
					source={source}
					attemptId="att-1"
					media={null}
					disabled={false}
					onUploadingChange={onUploadingChange}
					onAlreadySubmitted={noop}
					onAuthError={noop}
				/>
			</QueryClientProvider>,
		);

		const rawVideo = new File([new Uint8Array(4096)], "clip.mp4", {
			type: "video/mp4",
		});
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: { files: [rawVideo] },
		});

		// Sau khi upload lần 1 rớt mạng -> nút Thử lại xuất hiện
		await waitFor(() => {
			expect(screen.getByTestId("speaking-upload-error")).toBeTruthy();
		});
		expect(extractAudioFileFromVideoMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaMock.mock.calls[0]?.[1]).toBe(extractedFile);
		expect(uploadQuizMediaMock.mock.calls[0]?.[2]).toBe("audio/mp4");

		// Bấm Thử lại -> upload thẳng file audio đã tách, KHÔNG tách lại!
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		await waitFor(() => {
			expect(uploadQuizMediaMock).toHaveBeenCalledTimes(2);
		});
		expect(extractAudioFileFromVideoMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaMock.mock.calls[1]?.[1]).toBe(extractedFile);
	});

	it("hủy giữa lúc đang tách audio đưa panel về idle sạch và không gọi PUT /media", async () => {
		const { qc, source } = createPanelQc();
		extractAudioFileFromVideoMock.mockImplementation(
			(_f: File, _t: string, opts?: { signal?: AbortSignal }) =>
				new Promise((resolve) => {
					opts?.signal?.addEventListener("abort", () => {
						resolve({
							ok: false,
							code: "aborted",
							message: "",
							retryable: false,
						});
					});
				}),
		);

		render(
			<QueryClientProvider client={qc}>
				<SpeakingSubmissionPanel
					source={source}
					attemptId="att-1"
					media={null}
					disabled={false}
					onUploadingChange={noop}
					onAlreadySubmitted={noop}
					onAuthError={noop}
				/>
			</QueryClientProvider>,
		);

		const rawVideo = new File([new Uint8Array(4096)], "clip.mp4", {
			type: "video/mp4",
		});
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: { files: [rawVideo] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("speaking-cancel-btn")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("speaking-cancel-btn"));

		await waitFor(() => {
			expect(screen.queryByTestId("speaking-upload-attachment")).toBeNull();
			expect(screen.queryByTestId("speaking-upload-error")).toBeNull();
		});
		expect(uploadQuizMediaMock).not.toHaveBeenCalled();
	});

	it("hủy khi đang upload sau bước tách audio vẫn abort request PUT /media", async () => {
		const { qc, source } = createPanelQc();
		const extractedFile = new File([new Uint8Array(512)], "clip.m4a", {
			type: "audio/mp4",
		});
		extractAudioFileFromVideoMock.mockResolvedValue({
			ok: true,
			file: extractedFile,
			type: "audio/mp4",
			method: "demux",
		});
		let uploadAborted = false;
		uploadQuizMediaMock.mockImplementation(
			(
				_attemptId: string,
				_file: File,
				_type: string,
				opts?: { signal?: AbortSignal },
			) =>
				new Promise((_resolve, reject) => {
					opts?.signal?.addEventListener("abort", () => {
						uploadAborted = true;
						reject(new DOMException("Aborted", "AbortError"));
					});
				}),
		);

		render(
			<QueryClientProvider client={qc}>
				<SpeakingSubmissionPanel
					source={source}
					attemptId="att-1"
					media={null}
					disabled={false}
					onUploadingChange={noop}
					onAlreadySubmitted={noop}
					onAuthError={noop}
				/>
			</QueryClientProvider>,
		);

		const rawVideo = new File([new Uint8Array(4096)], "clip.mp4", {
			type: "video/mp4",
		});
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: { files: [rawVideo] },
		});

		await waitFor(() => {
			expect(uploadQuizMediaMock).toHaveBeenCalledTimes(1);
			expect(
				screen
					.getByTestId("speaking-upload-attachment")
					.getAttribute("data-upload-stage"),
			).toBe("uploading");
		});
		fireEvent.click(screen.getByTestId("speaking-cancel-btn"));

		await waitFor(() => {
			expect(uploadAborted).toBe(true);
			expect(screen.queryByTestId("speaking-upload-attachment")).toBeNull();
		});
	});
});

describe("QuizSpeakingFooter — giữ contract navigator-progress", () => {
	it("có testid cho helper e2e và trạng thái file", () => {
		expect(
			renderToStaticMarkup(<QuizSpeakingFooter hasMedia={false} />),
		).toContain('data-testid="navigator-progress"');
		expect(renderToStaticMarkup(<QuizSpeakingFooter hasMedia />)).toContain(
			"Đã tải file bài nói",
		);
	});
});
