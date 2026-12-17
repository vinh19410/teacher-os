// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	QuizAttemptMediaItem,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import { QuizSpeakingFooter } from "@teacher-os/ui/components/quiz/quiz-speaking-footer";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type SpeakingQueueStatus,
	SpeakingSubmissionPanel,
	SpeakingSubmissionView,
	speakingMediaItemKey,
} from "@/components/quiz/speaking-submission-panel";
import { HttpError } from "@/lib/query-client";
import { quizDetailQueryOptions, useStudentQuizDetail } from "@/lib/repos/quiz";
import type {
	SpeakingBatchNotice,
	SpeakingUploadQueueItem,
	SpeakingUploadQueueSnapshot,
} from "@/lib/speaking-upload-queue";

const extractAudioFileFromVideoMock = vi.fn();
const uploadQuizMediaItemMock = vi.fn();
const deleteQuizMediaItemMock = vi.fn();

vi.mock("@/lib/speaking-video-audio-extractor", () => ({
	extractAudioFileFromVideo: (...args: unknown[]) =>
		extractAudioFileFromVideoMock(...args),
}));

vi.mock("@/lib/repos/quiz", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/quiz")>();
	return {
		...actual,
		uploadQuizMediaItem: (...args: unknown[]) =>
			uploadQuizMediaItemMock(...args),
		deleteQuizMediaItem: (...args: unknown[]) =>
			deleteQuizMediaItemMock(...args),
	};
});

afterEach(() => {
	cleanup();
});

const noop = () => undefined;
const file = new File([new Uint8Array(1024)], "part2.m4a", {
	type: "audio/mp4",
});

function makeItem(
	index: number,
	overrides: Partial<QuizAttemptMediaItem> = {},
): QuizAttemptMediaItem {
	return {
		id: `media-${index}`,
		position: index,
		name: `part${index}.m4a`,
		type: "audio/mp4",
		size: 13_002_342,
		uploadedAt: "2026-10-02T05:40:00.000Z",
		...overrides,
	};
}

function makeQueueItem(
	overrides: Partial<SpeakingUploadQueueItem> = {},
): SpeakingUploadQueueItem {
	return {
		id: "q-1",
		sourceFile: file,
		sourceName: file.name,
		sourceSize: file.size,
		sourceType: "audio/mp4",
		displayName: file.name,
		displaySize: file.size,
		displayType: "audio/mp4",
		fingerprint: `${file.name}\x00${file.size}\x000`,
		isVideo: false,
		status: "queued",
		preparedFile: file,
		preparedType: "audio/mp4",
		extractedFrom: null,
		extractProgress: null,
		uploadProgress: 0,
		errorMessage: null,
		retryable: true,
		fromValidation: false,
		...overrides,
	};
}

function makeSnapshot(
	items: SpeakingUploadQueueItem[],
	overrides: Partial<SpeakingUploadQueueSnapshot> = {},
): SpeakingUploadQueueSnapshot {
	const inFlightCount = items.filter((i) => i.status !== "error").length;
	const errorCount = items.filter((i) => i.status === "error").length;
	const retryableErrorCount = items.filter(
		(i) => i.status === "error" && i.retryable,
	).length;
	return {
		items,
		inFlightCount,
		extractingCount: items.filter((i) => i.status === "extracting").length,
		errorCount,
		retryableErrorCount,
		busy: inFlightCount > 0,
		batchTotal: items.length,
		batchCompleted: 0,
		batchPercent: 0,
		...overrides,
	};
}

function renderView(
	overrides: {
		mediaItems?: QuizAttemptMediaItem[];
		queueSnapshot?: SpeakingUploadQueueSnapshot;
		notice?: SpeakingBatchNotice | null;
		localPreviews?: Record<
			string,
			{ url: string; extractedFrom: { name: string; size: number } | null }
		>;
	} = {},
) {
	return renderToStaticMarkup(
		<SpeakingSubmissionView
			attemptId="attempt-1"
			mediaItems={overrides.mediaItems ?? []}
			queueSnapshot={overrides.queueSnapshot}
			notice={overrides.notice ?? null}
			localPreviews={overrides.localPreviews ?? {}}
			disabled={false}
			onFiles={noop}
			onReject={noop}
			onCancelItem={noop}
			onRetryItem={noop}
			onRetryAll={noop}
			onDismissError={noop}
			onDismissAllErrors={noop}
			onRequestDelete={noop}
		/>,
	);
}

describe("SpeakingSubmissionView — 3 trạng thái & 6 stage hàng đợi multi-upload", () => {
	it("0/10 file: dropzone multiple mặc định với copy Phương án A (10 file · 50 MB audio / 200 MB video)", () => {
		const html = renderView();
		expect(html).toContain("Bài nói của bạn");
		expect(html).toContain("0/10 file");
		expect(html).toContain('role="button"');
		expect(html).toContain('aria-label="Kéo thả file vào đây hoặc chọn file"');
		expect(html).toContain("multiple");
		expect(html).toContain(
			"Tối đa 10 file · âm thanh tối đa 50 MB/file hoặc video tối đa 200 MB/file.",
		);
		expect(html).not.toContain("25 MB");
		expect(html).not.toContain("Thay file");
		expect(html).not.toContain("speaking-replace-input");
	});

	it("1..9/10 file: đánh số 1..N, nút Xoá, không còn Thay file, dropzone compact Thêm file", () => {
		const item1 = makeItem(1, { name: "part1.mp3", size: 4 * 1024 * 1024 });
		const item2 = makeItem(2, { name: "part2.m4a", size: 13_002_342 });
		const html = renderView({
			mediaItems: [item1, item2],
			localPreviews: {
				"media-2": {
					url: "blob:part2",
					extractedFrom: { name: "clip.mp4", size: 42 * 1024 * 1024 },
				},
			},
		});
		expect(html).toContain('data-testid="speaking-media-list"');
		expect(html).toContain("2/10 file");
		expect(html).toContain("part1.mp3");
		expect(html).toContain("part2.m4a");
		expect(html).toContain("12,4 MB");
		expect(html).toContain("Đã tải lên");
		expect(html).toContain('data-testid="speaking-delete-btn"');
		expect(html).not.toContain("Thay file");
		expect(html).toContain("Nghe lại bài nói");
		expect(html).toContain('data-testid="speaking-extracted-hint"');
		expect(html).toContain("42 MB → 12,4 MB");
		expect(html).toContain("Thêm file");
		expect(html).toContain("Còn thêm được 8/10 file");
		expect(html).not.toContain('data-testid="speaking-max-files-notice"');
	});

	it("10/10 file: ẩn dropzone hoàn toàn và hiện speaking-max-files-notice", () => {
		const tenItems = Array.from({ length: 10 }, (_, idx) =>
			makeItem(idx + 1, { name: `part${idx + 1}.mp3` }),
		);
		const html = renderView({ mediaItems: tenItems });
		expect(html).toContain("10/10 file");
		expect(html).toContain('data-testid="speaking-max-files-notice"');
		expect(html).toContain(
			"Đã đạt tối đa 10 file. Hãy xoá bớt file nếu bạn muốn tải thêm file khác.",
		);
		expect(html).not.toContain('data-testid="media-dropzone-input"');
	});

	it("speakingMediaItemKey dùng 5-tuple có id chống va chạm", () => {
		const a = makeItem(1, { id: "id-a", name: "same.mp3" });
		const b = makeItem(1, { id: "id-b", name: "same.mp3" });
		expect(speakingMediaItemKey(a)).not.toBe(speakingMediaItemKey(b));
	});

	it("hàng đợi: queued, extracting (indeterminate & determinate), uploading, processing giữ 'Đang xử lý…', error", () => {
		const videoFile = new File([new Uint8Array(2048)], "speaking-clip.mov", {
			type: "video/quicktime",
		});

		const queuedHtml = renderView({
			queueSnapshot: makeSnapshot([makeQueueItem({ status: "queued" })]),
		});
		expect(queuedHtml).toContain('data-upload-stage="queued"');
		expect(queuedHtml).toContain("Đang chờ tải lên…");

		const extractingHtml = renderView({
			queueSnapshot: makeSnapshot([
				makeQueueItem({
					status: "extracting",
					displayName: videoFile.name,
					displayType: "video/quicktime",
					isVideo: true,
					extractProgress: null,
				}),
			]),
		});
		expect(extractingHtml).toContain('data-upload-stage="extracting"');
		expect(extractingHtml).toContain("Đang tách âm thanh từ video…");
		expect(extractingHtml).not.toContain("aria-valuenow");
		expect(extractingHtml).toContain('data-testid="speaking-cancel-btn"');

		const uploadingHtml = renderView({
			queueSnapshot: makeSnapshot([
				makeQueueItem({ status: "uploading", uploadProgress: 0.5 }),
			]),
		});
		expect(uploadingHtml).toContain('aria-valuenow="50"');
		expect(uploadingHtml).toContain("50% đã tải");
		expect(uploadingHtml).toContain("Hủy");

		// OV-07: processing giữ đúng chuỗi "Đang xử lý…" và ẩn nút Hủy
		const processingHtml = renderView({
			queueSnapshot: makeSnapshot([
				makeQueueItem({ status: "processing", uploadProgress: 1 }),
			]),
		});
		expect(processingHtml).toContain("Đang xử lý…");
		expect(processingHtml).not.toContain(">Hủy<");

		// 1 lỗi → gắn role="alert" trực tiếp lên dòng lỗi, text-destructive 100% opacity & reflow 320px
		const singleErrHtml = renderView({
			queueSnapshot: makeSnapshot([
				makeQueueItem({
					status: "error",
					retryable: true,
					errorMessage: "Không tải lên được — kiểm tra kết nối.",
				}),
			]),
		});
		expect(singleErrHtml).toContain('data-testid="speaking-upload-error"');
		expect(singleErrHtml).toContain('data-retryable="true"');
		expect(singleErrHtml).toContain('role="alert"');
		expect(singleErrHtml).toContain(
			"group-data-[state=error]/attachment:text-destructive",
		);
		expect(singleErrHtml).not.toContain(
			"group-data-[state=error]/attachment:text-destructive/80",
		);
		expect(singleErrHtml).toContain("min-w-[140px]");
		expect(singleErrHtml).toContain("basis-36");
		expect(singleErrHtml).toContain('data-testid="speaking-retry-btn"');
		expect(singleErrHtml).toContain('data-testid="speaking-dismiss-error-btn"');

		// >= 2 lỗi → role="alert" CHỈ gắn 1 lần trên header tổng, KHÔNG gắn lên từng thẻ
		const multiErrHtml = renderView({
			queueSnapshot: makeSnapshot([
				makeQueueItem({
					id: "e1",
					status: "error",
					retryable: true,
					errorMessage: "Lỗi mạng 1",
				}),
				makeQueueItem({
					id: "e2",
					status: "error",
					retryable: true,
					errorMessage: "Lỗi mạng 2",
				}),
			]),
		});
		expect(multiErrHtml.match(/role="alert"/g)).toHaveLength(1);
		expect(multiErrHtml).toContain("2 file chưa tải lên được");
		expect(multiErrHtml).toContain('data-testid="speaking-retry-all-btn"');
		expect(multiErrHtml).toContain(
			'data-testid="speaking-dismiss-all-errors-btn"',
		);
	});

	it("video đã tải: nút Xem lại bài nói; notice hiển thị hộp warn/destructive", () => {
		const html = renderView({
			mediaItems: [makeItem(1, { name: "clip.mov", type: "video/quicktime" })],
			notice: { tone: "destructive", message: "Định dạng không hỗ trợ." },
		});
		expect(html).toContain("Xem lại bài nói");
		expect(html).toContain('data-testid="speaking-batch-notice"');
		expect(html).toContain("bg-destructive-soft");
	});
});

describe("SpeakingSubmissionPanel — tích hợp queue, retry video không tách lại, cancel & delete per-id", () => {
	beforeEach(() => {
		extractAudioFileFromVideoMock.mockReset();
		uploadQuizMediaItemMock.mockReset();
		deleteQuizMediaItemMock.mockReset();
		if (typeof URL.createObjectURL !== "function") {
			URL.createObjectURL = vi.fn(() => "blob:mock-audio");
		}
		if (typeof URL.revokeObjectURL !== "function") {
			URL.revokeObjectURL = vi.fn();
		}
	});

	function createPanelQc(initialItems: QuizAttemptMediaItem[] = []) {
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
				media: initialItems[0]
					? {
							name: initialItems[0].name,
							type: initialItems[0].type,
							size: initialItems[0].size,
							uploadedAt: initialItems[0].uploadedAt,
						}
					: null,
				mediaItems: initialItems,
			},
		};
		qc.setQueryData(quizDetailQueryOptions(source).queryKey, detail);
		return { qc, source };
	}

	function ReactivePanelWrapper({
		source,
		attemptId,
		onQueueStatusChange,
	}: {
		source: { kind: "assignment"; id: string };
		attemptId: string;
		onQueueStatusChange?: (status: SpeakingQueueStatus) => void;
	}) {
		const q = useStudentQuizDetail(source);
		const items = q.data?.attempt?.mediaItems ?? [];
		return (
			<SpeakingSubmissionPanel
				source={source}
				attemptId={attemptId}
				mediaItems={items}
				disabled={false}
				onQueueStatusChange={onQueueStatusChange}
				onAlreadySubmitted={noop}
				onAuthError={noop}
			/>
		);
	}

	it("chọn clip.mp4 → tách audio trước POST → retry lỗi mạng KHÔNG tách lại video", async () => {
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
		uploadQuizMediaItemMock
			.mockRejectedValueOnce(new HttpError(0, "network down"))
			.mockResolvedValueOnce({
				item: makeItem(1, { name: "clip.m4a", size: 512 }),
				media: {
					name: "clip.m4a",
					type: "audio/mp4",
					size: 512,
					uploadedAt: "2026-12-16T10:00:00.000Z",
				},
				count: 1,
			});

		render(
			<QueryClientProvider client={qc}>
				<ReactivePanelWrapper source={source} attemptId="att-1" />
			</QueryClientProvider>,
		);

		const rawVideo = new File([new Uint8Array(4096)], "clip.mp4", {
			type: "video/mp4",
		});
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: { files: [rawVideo] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("speaking-upload-error")).toBeTruthy();
		});
		expect(extractAudioFileFromVideoMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaItemMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaItemMock.mock.calls[0]?.[1]).toBe(extractedFile);

		fireEvent.click(screen.getByTestId("speaking-retry-btn"));
		await waitFor(() => {
			expect(uploadQuizMediaItemMock).toHaveBeenCalledTimes(2);
			expect(screen.getByTestId("speaking-media-item")).toBeTruthy();
		});
		expect(extractAudioFileFromVideoMock).toHaveBeenCalledTimes(1);
		expect(uploadQuizMediaItemMock.mock.calls[1]?.[1]).toBe(extractedFile);
		expect(screen.getByTestId("speaking-extracted-hint")).toBeTruthy();
	});

	it("xoá 1 file trong nhiều file → dialog phân biệt đúng số file còn lại & revoke đúng blob URL của file bị xoá", async () => {
		const item1 = makeItem(1, { id: "m1", name: "part1.mp3" });
		const item2 = makeItem(2, { id: "m2", name: "part2.mp3" });
		const { qc, source } = createPanelQc([item1, item2]);
		deleteQuizMediaItemMock.mockResolvedValue({
			ok: true,
			media: {
				name: item2.name,
				type: item2.type,
				size: item2.size,
				uploadedAt: item2.uploadedAt,
			},
			count: 1,
		});

		render(
			<QueryClientProvider client={qc}>
				<ReactivePanelWrapper source={source} attemptId="att-1" />
			</QueryClientProvider>,
		);

		const deleteBtns = screen.getAllByTestId("speaking-delete-btn");
		expect(deleteBtns).toHaveLength(2);
		fireEvent.click(deleteBtns[0]!);

		const dialog = screen.getByRole("alertdialog", {
			name: "Xoá file bài nói?",
		});
		expect(dialog.textContent).toContain('Chỉ file "part1.mp3" sẽ bị xoá.');
		expect(dialog.textContent).toContain(
			"1 file bài nói còn lại vẫn được giữ nguyên.",
		);

		fireEvent.click(within(dialog).getByRole("button", { name: "Xoá" }));

		await waitFor(() => {
			expect(deleteQuizMediaItemMock).toHaveBeenCalledWith("att-1", "m1");
			expect(screen.getAllByTestId("speaking-media-item")).toHaveLength(1);
		});
		expect(screen.getByTestId("speaking-media-name").textContent).toBe(
			"part2.mp3",
		);
	});

	it("hủy khi đang tách audio và khi đang upload hủy sạch item không gọi API thừa", async () => {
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
				<ReactivePanelWrapper source={source} attemptId="att-1" />
			</QueryClientProvider>,
		);

		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: {
				files: [
					new File([new Uint8Array(4096)], "clip.mp4", { type: "video/mp4" }),
				],
			},
		});
		await waitFor(() => {
			expect(screen.getByTestId("speaking-cancel-btn")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("speaking-cancel-btn"));

		await waitFor(() => {
			expect(screen.queryByTestId("speaking-upload-attachment")).toBeNull();
		});
		expect(uploadQuizMediaItemMock).not.toHaveBeenCalled();
	});

	it("409 MEDIA_LIMIT_EXCEEDED chỉ phát 1 role='alert' (speaking-batch-notice), không giữ thẻ lỗi & failedCount = 0", async () => {
		const initial8 = Array.from({ length: 8 }, (_, idx) =>
			makeItem(idx + 1, { id: `m-${idx + 1}`, name: `p${idx + 1}.mp3` }),
		);
		const { qc, source } = createPanelQc(initial8);
		const queueStatuses: SpeakingQueueStatus[] = [];

		uploadQuizMediaItemMock.mockRejectedValue(
			new HttpError(409, "media limit exceeded", {
				code: "MEDIA_LIMIT_EXCEEDED",
			}),
		);

		render(
			<QueryClientProvider client={qc}>
				<ReactivePanelWrapper
					source={source}
					attemptId="att-1"
					onQueueStatusChange={(status) => queueStatuses.push(status)}
				/>
			</QueryClientProvider>,
		);

		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: {
				files: [
					new File([new Uint8Array(1024)], "slot9.mp3", { type: "audio/mpeg" }),
					new File([new Uint8Array(1024)], "slot10.mp3", {
						type: "audio/mpeg",
					}),
				],
			},
		});

		await waitFor(() => {
			const notice = screen.getByTestId("speaking-batch-notice");
			expect(notice.getAttribute("data-tone")).toBe("destructive");
			expect(notice.getAttribute("role")).toBe("alert");
		});
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.queryByTestId("speaking-upload-error")).toBeNull();
		expect(uploadQuizMediaItemMock).toHaveBeenCalledTimes(1);
		expect(queueStatuses.at(-1)).toEqual({
			uploading: false,
			extracting: false,
			inFlightCount: 0,
			failedCount: 0,
		});
	});

	it("đợt 1 file lỗi bất đồng bộ chuyển focus từ nút Hủy vừa unmount sang Thử lại / Xoá", async () => {
		const { qc, source } = createPanelQc();
		let rejectFirst!: (err: unknown) => void;
		let rejectSecond!: (err: unknown) => void;

		uploadQuizMediaItemMock
			.mockImplementationOnce(
				() =>
					new Promise((_res, rej) => {
						rejectFirst = rej;
					}),
			)
			.mockImplementationOnce(
				() =>
					new Promise((_res, rej) => {
						rejectSecond = rej;
					}),
			);

		render(
			<QueryClientProvider client={qc}>
				<ReactivePanelWrapper source={source} attemptId="att-1" />
			</QueryClientProvider>,
		);

		// Lỗi retryable -> focus về speaking-retry-btn
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: {
				files: [
					new File([new Uint8Array(1024)], "retry-me.mp3", {
						type: "audio/mpeg",
					}),
				],
			},
		});
		await waitFor(() => {
			expect(screen.getByTestId("speaking-cancel-btn")).toBeTruthy();
		});
		const cancelBtn1 = screen.getByTestId("speaking-cancel-btn");
		cancelBtn1.focus();
		expect(document.activeElement).toBe(cancelBtn1);

		rejectFirst(new HttpError(0, "network down"));
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByTestId("speaking-retry-btn"),
			);
		});

		fireEvent.click(screen.getByTestId("speaking-dismiss-error-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("speaking-upload-error")).toBeNull();
		});

		// Lỗi non-retryable -> focus về speaking-dismiss-error-btn
		fireEvent.change(screen.getByTestId("media-dropzone-input"), {
			target: {
				files: [
					new File([new Uint8Array(1024)], "bad-codec.mp3", {
						type: "audio/mpeg",
					}),
				],
			},
		});
		await waitFor(() => {
			expect(screen.getByTestId("speaking-cancel-btn")).toBeTruthy();
		});
		const cancelBtn2 = screen.getByTestId("speaking-cancel-btn");
		cancelBtn2.focus();
		expect(document.activeElement).toBe(cancelBtn2);

		rejectSecond(new HttpError(415, "unsupported media"));
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByTestId("speaking-dismiss-error-btn"),
			);
		});
	});
});

describe("QuizSpeakingFooter — giữ contract navigator-progress (OV-07)", () => {
	it("có testid cho helper e2e và mọi trạng thái số lượng / in-flight", () => {
		expect(
			renderToStaticMarkup(<QuizSpeakingFooter hasMedia={false} />),
		).toContain("Chưa tải file bài nói");
		expect(renderToStaticMarkup(<QuizSpeakingFooter hasMedia />)).toContain(
			"Đã tải file bài nói",
		);
		expect(
			renderToStaticMarkup(
				<QuizSpeakingFooter hasMedia mediaCount={3} inFlightCount={0} />,
			),
		).toContain("Đã tải file bài nói (3/10)");
		expect(
			renderToStaticMarkup(
				<QuizSpeakingFooter
					hasMedia={false}
					mediaCount={0}
					inFlightCount={2}
				/>,
			),
		).toContain("Đang tải lên 2 file…");
		expect(
			renderToStaticMarkup(
				<QuizSpeakingFooter hasMedia mediaCount={2} inFlightCount={3} />,
			),
		).toContain("Đang tải lên (2/10 file đã xong)…");
	});
});
