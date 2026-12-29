// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CourseCatalogResponse } from "@teacher-os/api/course-contracts";
import {
	PLACEMENT_DRAFT_CONFLICT_CODE,
	type PlacementError,
	type PlacementPublishedBand,
	type PlacementSubmissionDetail,
	type PlacementSubmissionDraftResponse,
} from "@teacher-os/api/placement-test-contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeGradingBackup } from "@/hooks/use-grading-auto-save";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const reauthMock = vi.hoisted(() => vi.fn());
const exportPdfMock = vi.hoisted(() =>
	vi.fn<(submission: PlacementSubmissionDetail) => Promise<void>>(),
);
vi.mock("@tanstack/react-router", () => ({
	useBlocker: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/reauth", () => ({ reauth: reauthMock }));
vi.mock("@/lib/placement-result-pdf", () => ({
	exportPlacementResultPdf: (submission: PlacementSubmissionDetail) =>
		exportPdfMock(submission),
}));

import {
	initialPlacementGrading,
	PLACEMENT_AI_POLL_MS,
	PlacementSubmissionPanel,
} from "./placement-submission-panel";

const clipboardWriteMock = vi.fn(async () => {});

beforeAll(() => {
	Element.prototype.scrollIntoView = () => {};
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText: clipboardWriteMock },
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText: clipboardWriteMock },
	});
	toastMock.success.mockReset();
	toastMock.error.mockReset();
	exportPdfMock.mockReset();
	clipboardWriteMock.mockReset().mockResolvedValue(undefined);
});

const WRITING = "Hello Sarah, I goes to school yesterday.";
const TRANSCRIPT = "I like play football with my friend.";

function err(
	id: string,
	quote: string,
	overrides: Partial<PlacementError> = {},
): PlacementError {
	return {
		id,
		category: "grammar",
		quote,
		start: null,
		end: null,
		correction: "",
		explanation: "",
		...overrides,
	};
}

const BAND: PlacementPublishedBand = {
	min: 0,
	max: 100,
	cefr: "B1",
	course: "comm-2",
	courseLabel: "Giao tiếp 2",
	displayCourse: "Giao tiếp 2",
	advice: "",
};

function makeSub(
	overrides: Partial<PlacementSubmissionDetail> = {},
): PlacementSubmissionDetail {
	return {
		id: "sub-1",
		leadId: "lead-1",
		studentName: "Nguyễn Thu Hà",
		studentPhone: "0909123456",
		testVersion: 2,
		status: "pending_grading",
		submittedAt: "2026-11-14T10:00:00.000Z",
		snapshot: {
			version: 2,
			bands: [BAND],
			parts: [
				{ id: "listening", title: "Listening", clips: [] },
				{ id: "vocab-grammar", title: "G&V", questions: [] },
				{ id: "reading", title: "Reading", passages: [] },
				{
					id: "writing",
					title: "Writing",
					promptTitle: "Email",
					promptBody: "Write",
					minWords: 50,
					maxWords: 80,
				},
				{ id: "speaking", title: "Speaking", tasks: [] },
			],
		},
		answers: { listening: {}, vocabGrammar: {}, reading: {} },
		objective: {
			listening: { correct: 8, total: 10, pct: 80 },
			vocabGrammar: { correct: 6, total: 10, pct: 60 },
			reading: { correct: 7, total: 10, pct: 70 },
			totalCorrect: 21,
			totalQuestions: 30,
			averagePct: 70,
			byLevel: [],
			items: [],
			provisionalBand: BAND,
			provisionalSummary: "Tạm tính B1",
		},
		writingText: WRITING,
		writingWordCount: 7,
		speakingStatus: "uploaded",
		speakingMediaUrl: null,
		speakingMediaMime: "audio/webm",
		speakingMediaSize: 100,
		speakingDurationSec: 30,
		writingRubric: null,
		writingScore: null,
		writingCriterionComments: null,
		speakingRubric: null,
		speakingScore: null,
		speakingCriterionComments: null,
		teacherFeedback: "",
		finalBandLevel: null,
		finalCourseId: null,
		finalCourse: null,
		finalDisplayCourse: null,
		finalScorePct: null,
		finalNote: "",
		gradedAt: null,
		zaloText: "",
		aiStatus: "none",
		aiErrorCode: null,
		aiDraftedAt: null,
		aiWriting: null,
		aiSpeaking: null,
		speakingTranscript: "",
		writingErrors: null,
		speakingErrors: null,
		resultUrl: null,
		resultEmailStatus: null,
		...overrides,
	};
}

const DRAFTED = makeSub({
	aiStatus: "drafted",
	aiDraftedAt: "2026-11-15T09:00:00.000Z",
	speakingTranscript: TRANSCRIPT,
	aiWriting: {
		errors: [err("w1", "goes", { correction: "went" })],
	},
	aiSpeaking: {
		errors: [
			err("s1", "like play", {
				correction: "like playing",
				explanation: "like + V-ing",
			}),
			err("s2", "friend", { category: "pronunciation" }),
		],
	},
});

const ACTIVE_COURSES: CourseCatalogResponse = {
	categories: [
		{
			id: "cat-comm",
			name: "Giao Tiếp",
			sortOrder: 0,
			isActive: true,
			createdAt: "2026-11-01T00:00:00.000Z",
			updatedAt: "2026-11-01T00:00:00.000Z",
			courses: [
				{
					id: "course-comm-1",
					categoryId: "cat-comm",
					name: "Communication English Level 1",
					sortOrder: 0,
					isActive: true,
					createdAt: "2026-11-01T00:00:00.000Z",
					updatedAt: "2026-11-01T00:00:00.000Z",
				},
				{
					id: "course-comm-2",
					categoryId: "cat-comm",
					name: "Communication English Level 2",
					sortOrder: 1,
					isActive: true,
					createdAt: "2026-11-01T00:00:00.000Z",
					updatedAt: "2026-11-01T00:00:00.000Z",
				},
			],
		},
		{
			id: "cat-ielts",
			name: "IELTS",
			sortOrder: 1,
			isActive: true,
			createdAt: "2026-11-01T00:00:00.000Z",
			updatedAt: "2026-11-01T00:00:00.000Z",
			courses: [
				{
					id: "course-ielts-1",
					categoryId: "cat-ielts",
					name: "Foundation",
					sortOrder: 0,
					isActive: true,
					createdAt: "2026-11-01T00:00:00.000Z",
					updatedAt: "2026-11-01T00:00:00.000Z",
				},
				{
					id: "course-ielts-2",
					categoryId: "cat-ielts",
					name: "Pre IELTS",
					sortOrder: 1,
					isActive: true,
					createdAt: "2026-11-01T00:00:00.000Z",
					updatedAt: "2026-11-01T00:00:00.000Z",
				},
			],
		},
	],
};

type Handler = (
	url: string,
	method: string,
	body: unknown,
) =>
	| PlacementSubmissionDetail
	| CourseCatalogResponse
	| Response
	| Promise<Response>
	| undefined;

function stubFetch(handler: Handler) {
	const calls: Array<{
		url: string;
		method: string;
		body: unknown;
		headers: Headers;
	}> = [];
	const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const method = init?.method ?? "GET";
		const body = init?.body ? JSON.parse(String(init.body)) : undefined;
		calls.push({ url, method, body, headers: new Headers(init?.headers) });
		const data = handler(url, method, body);
		if (data instanceof Promise) return data;
		if (data instanceof Response) return Promise.resolve(data);
		if (data) {
			return Promise.resolve(
				new Response(JSON.stringify(data), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/courses?activeOnly=true") && method === "GET") {
			return Promise.resolve(
				new Response(JSON.stringify(ACTIVE_COURSES), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
		}
		return Promise.resolve(new Response("not found", { status: 404 }));
	});
	vi.stubGlobal("fetch", fetchMock);
	return calls;
}

function renderPanel() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<PlacementSubmissionPanel leadId="lead-1" />
		</QueryClientProvider>,
	);
}

const isGet = (url: string, method: string) =>
	url.endsWith("/placement-submission") && method === "GET";

describe("initialPlacementGrading", () => {
	it("chưa chốt + có nháp AI → chỉ lấy lỗi từ AI (định vị offset), điểm IELTS khởi tạo rỗng", () => {
		const init = initialPlacementGrading(DRAFTED);
		expect(init.writingRubric).toEqual({
			task: null,
			coherence: null,
			lexical: null,
			grammar: null,
		});
		expect(init.writingScore).toBeNull();
		expect(init.writingCriterionComments).toEqual({
			task: "",
			coherence: "",
			lexical: "",
			grammar: "",
		});
		expect(init.speakingRubric).toEqual({
			fluency: null,
			lexical: null,
			grammar: null,
			pronunciation: null,
		});
		expect(init.speakingScore).toBeNull();
		expect(init.speakingCriterionComments).toEqual({
			fluency: "",
			lexical: "",
			grammar: "",
			pronunciation: "",
		});
		expect(init.writingErrors[0]).toMatchObject({
			id: "w1",
			start: WRITING.indexOf("goes"),
		});
		expect(init.speakingErrors.map((e) => e.id)).toEqual(["s1", "s2"]);
	});

	it("đã chốt theo IELTS → prefill 4 tiêu chí + điểm tổng và lỗi đã lưu, bỏ qua nháp AI", () => {
		const init = initialPlacementGrading({
			...DRAFTED,
			gradedAt: "2026-11-15T10:00:00.000Z",
			writingRubric: { task: 6, coherence: 6.5, lexical: 6, grammar: 5.5 },
			writingScore: 6.5,
			writingCriterionComments: {
				task: "Trả lời đủ ý.",
				coherence: "",
				lexical: "Từ vựng khá.",
				grammar: "",
			},
			speakingRubric: {
				fluency: 7,
				lexical: 6.5,
				grammar: 6,
				pronunciation: 7,
			},
			speakingScore: 6.5,
			speakingCriterionComments: {
				fluency: "Nói tự nhiên.",
				lexical: "",
				grammar: "",
				pronunciation: "Rõ âm cuối.",
			},
			writingErrors: [],
			speakingErrors: [err("s9", "football")],
		});
		expect(init.writingRubric).toEqual({
			task: 6,
			coherence: 6.5,
			lexical: 6,
			grammar: 5.5,
		});
		expect(init.writingScore).toBe(6.5);
		expect(init.writingCriterionComments).toEqual({
			task: "Trả lời đủ ý.",
			coherence: "",
			lexical: "Từ vựng khá.",
			grammar: "",
		});
		expect(init.speakingRubric).toEqual({
			fluency: 7,
			lexical: 6.5,
			grammar: 6,
			pronunciation: 7,
		});
		expect(init.speakingScore).toBe(6.5);
		expect(init.speakingCriterionComments).toEqual({
			fluency: "Nói tự nhiên.",
			lexical: "",
			grammar: "",
			pronunciation: "Rõ âm cuối.",
		});
		expect(init.writingErrors).toEqual([]);
		expect(init.speakingErrors.map((e) => e.id)).toEqual(["s9"]);
		expect(init.includeSpeaking).toBe(true);
	});

	it("đã chốt theo thang cũ (legacy) → khởi tạo input IELTS rỗng để giáo viên nhập mới", () => {
		const init = initialPlacementGrading({
			...DRAFTED,
			gradedAt: "2026-11-15T10:00:00.000Z",
			writingRubric: { ct: 5, or: 5, lg: 5 },
			writingScore: 15,
			speakingRubric: { gv: 3, dm: 3, pr: 3, ic: 3 },
			speakingScore: 12,
			writingErrors: [],
			speakingErrors: [],
		});
		expect(init.writingRubric).toEqual({
			task: null,
			coherence: null,
			lexical: null,
			grammar: null,
		});
		expect(init.writingScore).toBeNull();
		expect(init.writingCriterionComments).toEqual({
			task: "",
			coherence: "",
			lexical: "",
			grammar: "",
		});
		expect(init.speakingRubric).toEqual({
			fluency: null,
			lexical: null,
			grammar: null,
			pronunciation: null,
		});
		expect(init.speakingScore).toBeNull();
		expect(init.speakingCriterionComments).toEqual({
			fluency: "",
			lexical: "",
			grammar: "",
			pronunciation: "",
		});
		expect(init.includeSpeaking).toBe(true);
	});
});

function setBandInput(testId: string, value: string) {
	fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

describe("PlacementSubmissionPanel — phân tích lỗi AI & chấm IELTS (#730, #800)", () => {
	it("processing → banner 'AI đang phân tích lỗi…' và poll đến khi có danh sách lỗi AI (không điền điểm)", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let gets = 0;
		stubFetch((url, method) => {
			if (!isGet(url, method)) return undefined;
			gets++;
			return gets === 1 ? makeSub({ aiStatus: "processing" }) : DRAFTED;
		});
		renderPanel();

		const status = await screen.findByTestId("placement-ai-status");
		expect(status.dataset.aiStatus).toBe("processing");
		expect(status.textContent).toContain("AI đang phân tích lỗi…");

		await act(async () => {
			await vi.advanceTimersByTimeAsync(PLACEMENT_AI_POLL_MS + 50);
		});
		await waitFor(() =>
			expect(screen.getByTestId("placement-ai-status").dataset.aiStatus).toBe(
				"drafted",
			),
		);
		expect(gets).toBe(2);
		// Lỗi AI về → highlight hiện, nhưng điểm IELTS vẫn rỗng & nút chốt khóa.
		expect(screen.getAllByTestId("writing-error-mark")).toHaveLength(1);
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("");
		expect(
			(screen.getByTestId("writing-overall-input") as HTMLInputElement).value,
		).toBe("");
		expect(
			(screen.getByTestId("save-placement-grade-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// Hết processing → không poll nữa.
		await act(async () => {
			await vi.advanceTimersByTimeAsync(PLACEMENT_AI_POLL_MS * 2);
		});
		expect(gets).toBe(2);
	});

	it("giữ form đang chấm khi một lượt poll bị từ chối", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let gets = 0;
		stubFetch((url, method) => {
			if (!isGet(url, method)) return undefined;
			gets++;
			return gets === 1
				? makeSub({ aiStatus: "processing" })
				: new Response("{}", { status: 503 });
		});
		renderPanel();
		await screen.findByTestId("placement-ai-status");
		setBandInput("writing-task-input", "6");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(PLACEMENT_AI_POLL_MS + 50);
		});
		await waitFor(() => expect(gets).toBeGreaterThan(1));
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("6.0");
	});

	it("failed → thông báo theo mã lỗi + nút 'Phân tích lại bằng AI' gọi POST ai-retry", async () => {
		let server = makeSub({
			aiStatus: "failed",
			aiErrorCode: "AI_GRADING_TIMEOUT",
		});
		const calls = stubFetch((url, method) => {
			if (isGet(url, method)) return server;
			if (url.endsWith("/placement-submission/ai-retry") && method === "POST") {
				server = makeSub({ aiStatus: "processing" });
				return server;
			}
			return undefined;
		});
		renderPanel();

		const status = await screen.findByTestId("placement-ai-status");
		expect(status.dataset.aiStatus).toBe("failed");
		expect(status.textContent).toContain("quá thời gian chờ");

		fireEvent.click(screen.getByTestId("placement-ai-retry-btn"));
		await waitFor(() =>
			expect(screen.getByTestId("placement-ai-status").dataset.aiStatus).toBe(
				"processing",
			),
		);
		const retryCall = calls.find(
			(c) => c.method === "POST" && c.url.endsWith("/ai-retry"),
		);
		expect(retryCall?.headers.get("content-type")).toBe("application/json");
		expect(retryCall?.body).toEqual({});
		expect(toastMock.success).toHaveBeenCalled();
	});

	it("aiStatus none, không có bài để chấm → giữ UI chấm tay, không banner, không highlight, nút lưu khóa tới khi nhập đủ", async () => {
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({ writingText: "", speakingStatus: "skipped" })
				: undefined,
		);
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		expect(screen.queryByTestId("placement-ai-status")).toBeNull();
		expect(screen.queryAllByTestId("writing-error-mark")).toHaveLength(0);
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("");
		expect(
			(screen.getByTestId("save-placement-grade-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(screen.getByTestId("save-placement-grade-hint")).toBeTruthy();
	});

	it("bảo trì thì không báo nhầm là AI chưa được bật", async () => {
		stubFetch((url, method) => {
			if (isGet(url, method)) {
				return makeSub({ speakingStatus: "pending_upload" });
			}
			return url.endsWith("/ai-retry")
				? Response.json(
						{ error: "Hệ thống đang bảo trì.", code: "MAINTENANCE" },
						{ status: 503 },
					)
				: undefined;
		});
		renderPanel();
		await screen.findByTestId("placement-ai-status");
		fireEvent.click(screen.getByTestId("placement-ai-retry-btn"));
		await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
		expect(String(toastMock.error.mock.calls[0]?.[0])).not.toContain(
			"chưa được bật",
		);
	});

	it("aiStatus none + có bài viết (upload bỏ ngang) → nút 'Phân tích lỗi bằng AI'; server 503 → toast chưa bật", async () => {
		const calls = stubFetch((url, method) => {
			if (isGet(url, method)) {
				return makeSub({ speakingStatus: "pending_upload" });
			}
			if (url.endsWith("/ai-retry") && method === "POST") {
				return Response.json(
					{ error: "AI_GRADING_DISABLED", code: "AI_GRADING_DISABLED" },
					{ status: 503 },
				);
			}
			return undefined;
		});
		renderPanel();
		const status = await screen.findByTestId("placement-ai-status");
		expect(status.dataset.aiStatus).toBe("none");
		const button = screen.getByTestId("placement-ai-retry-btn");
		expect(button.textContent).toContain("Phân tích lỗi bằng AI");
		fireEvent.click(button);
		await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
		expect(String(toastMock.error.mock.calls[0]?.[0])).toContain(
			"Phân tích lỗi AI chưa được bật",
		);
		expect(calls.filter((c) => c.url.endsWith("/ai-retry"))).toHaveLength(1);
	});

	it("kết quả đã chốt → ẩn nút phân tích lại bằng AI", async () => {
		stubFetch((url, method) =>
			isGet(url, method)
				? {
						...DRAFTED,
						status: "graded",
						gradedAt: "2026-11-15T10:00:00.000Z",
						writingRubric: {
							task: 6,
							coherence: 6,
							lexical: 6,
							grammar: 6,
						},
						writingScore: 6,
						speakingRubric: {
							fluency: 6.5,
							lexical: 6.5,
							grammar: 6,
							pronunciation: 6.5,
						},
						speakingScore: 6.5,
						writingErrors: [],
						speakingErrors: [],
						resultUrl: "https://example.test/r",
					}
				: undefined,
		);
		renderPanel();
		const status = await screen.findByTestId("placement-ai-status");
		expect(status.dataset.aiStatus).toBe("drafted");
		expect(screen.queryByTestId("placement-ai-retry-btn")).toBeNull();
	});

	it("danh sách lỗi AI mới về khi form đang sửa → không ghi đè điểm hay nhận xét, 'Áp dụng lỗi AI' chỉ cập nhật lỗi", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let server = makeSub({ aiStatus: "processing" });
		stubFetch((url, method) => (isGet(url, method) ? server : undefined));
		renderPanel();
		await screen.findByTestId("placement-ai-status");

		// Giáo viên nhập điểm IELTS và nhận xét tay trong lúc AI đang chạy.
		setBandInput("writing-task-input", "6.5");
		const feedback = screen.getByLabelText(
			"Nhận xét bài kiểm tra đầu vào",
		) as HTMLTextAreaElement;
		fireEvent.change(feedback, { target: { value: "Nhận xét tay." } });

		server = DRAFTED;
		await act(async () => {
			await vi.advanceTimersByTimeAsync(PLACEMENT_AI_POLL_MS + 50);
		});
		await waitFor(() =>
			expect(screen.getByTestId("placement-ai-status").dataset.aiStatus).toBe(
				"drafted",
			),
		);
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("6.5");
		expect(feedback.value).toBe("Nhận xét tay.");
		expect(screen.queryAllByTestId("writing-error-mark")).toHaveLength(0);

		fireEvent.click(screen.getByTestId("placement-ai-apply-draft-btn"));
		expect(screen.getAllByTestId("writing-error-mark")).toHaveLength(1);
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("6.5");
		expect(feedback.value).toBe("Nhận xét tay.");
		expect(screen.queryByTestId("placement-ai-apply-draft-btn")).toBeNull();
	});

	it("drafted → không có AiFeedbackNote, tự tính overall từ 4 tiêu chí, cho phép chỉnh tay overall, đồng bộ slider và gửi PATCH IELTS", async () => {
		exportPdfMock.mockResolvedValue(undefined);
		let patchBody: Record<string, unknown> | null = null;
		let server = DRAFTED;
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return server;
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				patchBody = body as Record<string, unknown>;
				server = {
					...DRAFTED,
					status: "graded",
					gradedAt: "2026-11-15T10:00:00.000Z",
					writingRubric: {
						task: 6,
						coherence: 6.5,
						lexical: 6,
						grammar: 6.5,
					},
					writingScore: 7,
					speakingRubric: {
						fluency: 6,
						lexical: 6.5,
						grammar: 6,
						pronunciation: 6.5,
					},
					speakingScore: 6.5,
					finalCourseId: (body as { courseId: string }).courseId,
					finalDisplayCourse: "IELTS - Foundation",
					writingErrors: (body as { writingErrors: PlacementError[] })
						.writingErrors,
					speakingErrors: (body as { speakingErrors: PlacementError[] })
						.speakingErrors,
					resultUrl: "https://example.test/placement-test/results/tok123",
					resultEmailStatus: "failed",
				};
				return server;
			}
			return undefined;
		});
		renderPanel();

		const status = await screen.findByTestId("placement-ai-status");
		expect(status.textContent).toContain(
			"Danh sách lỗi AI — chưa gửi học viên",
		);
		expect(screen.getByTestId("placement-ai-retry-btn")).toBeTruthy();

		// Chưa chốt → không hiện khối PDF hay link kết quả cũ
		expect(screen.queryByTestId("placement-result-pdf")).toBeNull();
		expect(screen.queryByTestId("placement-result-link")).toBeNull();

		// Không còn AiFeedbackNote hay RubricGuideDetails cũ
		expect(screen.queryByTestId("writing-ai-feedback")).toBeNull();
		expect(screen.queryByTestId("speaking-ai-feedback")).toBeNull();
		expect(screen.queryByTestId("writing-rubric-guide")).toBeNull();
		expect(screen.queryByTestId("speaking-rubric-guide")).toBeNull();

		const speakingMarks = screen.getAllByTestId("speaking-error-mark");
		expect(speakingMarks.map((m) => m.textContent)).toEqual([
			"like play",
			"friend",
		]);
		expect(speakingMarks[1]?.getAttribute("aria-label")).toContain(
			"Lỗi 2: Pronunciation",
		);

		const saveBtn = screen.getByTestId(
			"save-placement-grade-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(true);

		// Nhập đủ 4 tiêu chí Writing: (6 + 6.5 + 6 + 6.5) / 4 = 6.25 -> tự tính 6.5
		setBandInput("writing-task-input", "6");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6");
		setBandInput("writing-grammar-input", "6.5");
		expect(
			(screen.getByTestId("writing-overall-input") as HTMLInputElement).value,
		).toBe("6.5");

		const summary = screen.getByTestId("placement-score-summary");
		expect(summary.textContent).toContain("Writing Band 6.5/9");
		expect(summary.textContent).toContain("Speaking —");

		// Giáo viên chỉnh tay overall Writing thành 7.0 (override)
		setBandInput("writing-overall-input", "7");
		expect(summary.textContent).toContain("Writing Band 7.0/9");

		// Đồng bộ slider Speaking -> input số & tự tính overall Speaking
		const fluencySlider = document.getElementById(
			"speaking-fluency-slider",
		) as HTMLInputElement;
		fireEvent.change(fluencySlider, { target: { value: "6" } });
		expect(
			(screen.getByTestId("speaking-fluency-input") as HTMLInputElement).value,
		).toBe("6.0");

		setBandInput("speaking-lexical-input", "6.5");
		setBandInput("speaking-grammar-input", "6");
		setBandInput("speaking-pronunciation-input", "6.5");
		expect(
			(screen.getByTestId("speaking-overall-input") as HTMLInputElement).value,
		).toBe("6.5");
		expect(summary.textContent).toContain("Speaking Band 6.5/9");

		// Đủ điểm Writing & Speaking nhưng chưa chọn khóa đề xuất -> nút chốt vẫn khóa + hiện gợi ý
		expect(saveBtn.disabled).toBe(true);
		expect(screen.getByTestId("save-placement-grade-hint").textContent).toBe(
			"Chọn khóa học đề xuất để chốt kết quả.",
		);
		expect(screen.getByTestId("selected-course-preview").textContent).toBe(
			"Chưa chọn khóa đề xuất",
		);

		// Chọn khóa IELTS - Foundation -> mở khóa nút chốt, cập nhật preview & Zalo text
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.change(courseSelect, { target: { value: "course-ielts-1" } });

		expect(screen.getByTestId("selected-course-preview").textContent).toBe(
			"IELTS - Foundation",
		);
		expect(saveBtn.disabled).toBe(false);
		expect(screen.queryByTestId("save-placement-grade-hint")).toBeNull();

		// Copy Zalo trước khi chốt phải phản ánh khóa đề xuất đã chọn
		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		await waitFor(() =>
			expect(clipboardWriteMock).toHaveBeenCalledWith(
				expect.stringContaining("IELTS - Foundation"),
			),
		);

		// Nhập nhận xét & xoá lỗi Speaking số 2 rồi chốt.
		fireEvent.change(screen.getByLabelText("Nhận xét bài kiểm tra đầu vào"), {
			target: { value: "Nói khá trôi chảy." },
		});
		fireEvent.click(screen.getAllByLabelText("Xoá lỗi 2")[0] as HTMLElement);
		fireEvent.click(saveBtn);

		await waitFor(() => expect(patchBody).not.toBeNull());
		const sent = patchBody as unknown as {
			writingRubric: unknown;
			writingScore: number;
			writingCriterionComments: unknown;
			speakingRubric: unknown;
			speakingScore: number;
			speakingCriterionComments: unknown;
			courseId: string;
			teacherFeedback: string;
			writingErrors: PlacementError[];
			speakingErrors: PlacementError[];
		};
		expect(sent.writingRubric).toEqual({
			task: 6,
			coherence: 6.5,
			lexical: 6,
			grammar: 6.5,
		});
		expect(sent.writingScore).toBe(7);
		expect(sent.writingCriterionComments).toEqual({
			task: "",
			coherence: "",
			lexical: "",
			grammar: "",
		});
		expect(sent.speakingRubric).toEqual({
			fluency: 6,
			lexical: 6.5,
			grammar: 6,
			pronunciation: 6.5,
		});
		expect(sent.speakingScore).toBe(6.5);
		expect(sent.speakingCriterionComments).toEqual({
			fluency: "",
			lexical: "",
			grammar: "",
			pronunciation: "",
		});
		expect(sent.courseId).toBe("course-ielts-1");
		expect(sent.teacherFeedback).toBe("Nói khá trôi chảy.");
		expect(sent.writingErrors).toEqual([
			{
				...err("w1", "goes", { correction: "went" }),
				start: WRITING.indexOf("goes"),
				end: WRITING.indexOf("goes") + 4,
			},
		]);
		expect(sent.speakingErrors.map((e) => e.id)).toEqual(["s1"]);

		const pdfCard = await screen.findByTestId("placement-result-pdf");
		expect(pdfCard.textContent).toContain("Phiếu kết quả cho học viên (PDF)");
		expect(screen.queryByTestId("placement-result-link")).toBeNull();
		expect(screen.queryByTestId("copy-result-link-btn")).toBeNull();
		expect(
			screen.getByTestId("placement-result-email-status").textContent,
		).toBe("Gửi email kết quả lỗi — hãy tải phiếu PDF gửi qua Zalo.");
		fireEvent.click(screen.getByTestId("export-result-pdf-btn"));
		await waitFor(() => expect(exportPdfMock).toHaveBeenCalledWith(server));
		expect(screen.getByTestId("copy-zalo-result-btn")).toBeTruthy();
	}, 15_000);

	it("chuẩn hóa giá trị nhập số không hợp lệ khi blur và khóa lưu khi xóa trống", async () => {
		stubFetch((url, method) =>
			isGet(url, method) ? makeSub({ speakingStatus: "skipped" }) : undefined,
		);
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		const taskInput = screen.getByTestId(
			"writing-task-input",
		) as HTMLInputElement;
		fireEvent.focus(taskInput);
		fireEvent.change(taskInput, { target: { value: "6.3" } });
		fireEvent.blur(taskInput);
		expect(taskInput.value).toBe("6.5");

		fireEvent.focus(taskInput);
		fireEvent.change(taskInput, { target: { value: "12" } });
		fireEvent.blur(taskInput);
		expect(taskInput.value).toBe("9.0");

		fireEvent.focus(taskInput);
		fireEvent.change(taskInput, { target: { value: "-1" } });
		fireEvent.blur(taskInput);
		expect(taskInput.value).toBe("0.0");

		setBandInput("writing-coherence-input", "7");
		setBandInput("writing-lexical-input", "7");
		setBandInput("writing-grammar-input", "7");
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.change(courseSelect, { target: { value: "course-comm-1" } });
		const saveBtn = screen.getByTestId(
			"save-placement-grade-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(false);

		// Xóa trống 1 tiêu chí -> nút lưu khóa lại
		setBandInput("writing-task-input", "");
		expect(saveBtn.disabled).toBe(true);
	});

	it("bài đã chấm thang cũ (legacy) → hiện banner điểm cũ, input IELTS rỗng và copy Zalo giữ nguyên kết quả cũ", async () => {
		const clipboardWriteMock = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: clipboardWriteMock },
		});
		const legacyZalo = "Writing: 11/15 (73%)\nSpeaking: 17/20 (85%)";
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({
						status: "graded",
						gradedAt: "2026-11-10T10:00:00.000Z",
						writingRubric: { ct: 4, or: 4, lg: 3 },
						writingScore: 11,
						speakingRubric: { gv: 4, dm: 4, pr: 4, ic: 5 },
						speakingScore: 17,
						writingErrors: [],
						speakingErrors: [],
						zaloText: legacyZalo,
					})
				: undefined,
		);
		renderPanel();

		const banner = await screen.findByTestId("legacy-score-banner");
		expect(banner.textContent).toContain("Điểm cũ: Writing 11/15");
		expect(banner.textContent).toContain("Speaking 17/20");
		expect(
			(screen.getByTestId("writing-task-input") as HTMLInputElement).value,
		).toBe("");
		expect(
			(screen.getByTestId("save-placement-grade-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		await waitFor(() =>
			expect(clipboardWriteMock).toHaveBeenCalledWith(legacyZalo),
		);
	});

	it("student subject → tải từ /api/students/:id/placement-submission, fallback media URL, retry AI & gọi onGraded khi PATCH", async () => {
		const origCreateObjectURL = URL.createObjectURL;
		const origRevokeObjectURL = URL.revokeObjectURL;
		Object.defineProperty(URL, "createObjectURL", {
			configurable: true,
			writable: true,
			value: vi.fn(() => "blob:student-speaking"),
		});
		Object.defineProperty(URL, "revokeObjectURL", {
			configurable: true,
			writable: true,
			value: vi.fn(),
		});

		let server = makeSub({
			leadId: null,
			studentId: "st-9",
			speakingStatus: "uploaded",
			speakingMediaUrl: null,
			aiStatus: "failed",
			aiErrorCode: "AI_GRADING_FAILED",
		});
		const calls = stubFetch((url, method) => {
			if (url.endsWith("/api/students/st-9/placement-submission/media")) {
				return new Response(new Uint8Array([1, 2, 3]), {
					status: 200,
					headers: { "content-type": "audio/webm" },
				});
			}
			if (
				url.endsWith("/api/students/st-9/placement-submission") &&
				method === "GET"
			) {
				return server;
			}
			if (
				url.endsWith("/api/students/st-9/placement-submission/ai-retry") &&
				method === "POST"
			) {
				server = { ...server, aiStatus: "processing", aiErrorCode: null };
				return server;
			}
			if (
				url.endsWith("/api/students/st-9/placement-submission") &&
				method === "PATCH"
			) {
				server = {
					...server,
					status: "graded",
					gradedAt: "2026-11-17T05:10:00.000Z",
				};
				return server;
			}
			return undefined;
		});

		const onGraded = vi.fn();
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={client}>
				<PlacementSubmissionPanel
					subject={{ kind: "student", id: "st-9" }}
					onGraded={onGraded}
				/>
			</QueryClientProvider>,
		);

		await screen.findByTestId("placement-submission-panel");
		await waitFor(() => {
			expect(
				screen.getByTestId("speaking-media-player").getAttribute("src"),
			).toBe("blob:student-speaking");
		});

		fireEvent.click(screen.getByTestId("placement-ai-retry-btn"));
		await waitFor(() =>
			expect(screen.getByTestId("placement-ai-status").dataset.aiStatus).toBe(
				"processing",
			),
		);
		expect(onGraded).not.toHaveBeenCalled();

		setBandInput("writing-task-input", "6.5");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6.5");
		setBandInput("writing-grammar-input", "6.5");
		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.change(courseSelect, { target: { value: "course-ielts-2" } });

		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));
		await waitFor(() => expect(onGraded).toHaveBeenCalledTimes(1));
		expect(
			calls.some(
				(c) =>
					c.method === "PATCH" &&
					c.url.endsWith("/api/students/st-9/placement-submission"),
			),
		).toBe(true);

		Object.defineProperty(URL, "createObjectURL", {
			configurable: true,
			writable: true,
			value: origCreateObjectURL,
		});
		Object.defineProperty(URL, "revokeObjectURL", {
			configurable: true,
			writable: true,
			value: origRevokeObjectURL,
		});
	});

	it("404 với emptyFallback → render emptyFallback thay vì null", async () => {
		stubFetch(() => undefined);
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={client}>
				<PlacementSubmissionPanel
					studentId="st-empty"
					emptyFallback={<div>Chưa có bài nộp</div>}
				/>
			</QueryClientProvider>,
		);
		expect(await screen.findByText("Chưa có bài nộp")).toBeTruthy();
	});

	it("hiển thị mô tả chấm tự động 3 phần không chứa chữ 'khách quan'", async () => {
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		renderPanel();
		const panel = await screen.findByTestId("placement-submission-panel");
		expect(panel.textContent).toContain(
			"Chấm tự động 3 phần • giáo viên chấm Writing & Speaking",
		);
		expect(panel.textContent).not.toContain("khách quan");
	});

	it("mở lại bài đã chấm pre-fill đúng finalCourseId (kể cả khi khóa đã ẩn với optgroup fallback)", async () => {
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({
						status: "graded",
						gradedAt: "2026-11-16T08:00:00.000Z",
						writingRubric: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
						writingScore: 6,
						speakingStatus: "skipped",
						speakingRubric: null,
						speakingScore: null,
						finalCourseId: "course-hidden-old",
						finalDisplayCourse: "IELTS - Fast Track",
						writingErrors: [],
						speakingErrors: [],
					})
				: undefined,
		);
		renderPanel();

		const select = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(select.disabled).toBe(false));
		expect(select.value).toBe("course-hidden-old");
		expect(
			select.querySelector('optgroup[label="Khóa đã lưu (đã ẩn)"]'),
		).toBeTruthy();
		expect(select.textContent).toContain("IELTS - Fast Track (đã ẩn)");
		expect(screen.getByTestId("selected-course-preview").textContent).toBe(
			"IELTS - Fast Track",
		);
	});

	it("bài đã chấm cũ không có finalCourseId hiện ghi chú khóa đề xuất trước đó và báo lỗi server COURSE_INACTIVE", async () => {
		stubFetch((url, method) => {
			if (isGet(url, method)) {
				return makeSub({
					status: "graded",
					gradedAt: "2026-11-10T08:00:00.000Z",
					writingRubric: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
					writingScore: 6,
					speakingStatus: "skipped",
					speakingRubric: null,
					speakingScore: null,
					finalCourseId: null,
					finalDisplayCourse: "Giao tiếp 2",
					writingErrors: [],
					speakingErrors: [],
				});
			}
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				return Response.json(
					{
						error: "COURSE_INACTIVE",
						code: "COURSE_INACTIVE",
						message: "Khóa học đã bị ẩn, vui lòng chọn khóa đang hoạt động.",
					},
					{ status: 400 },
				);
			}
			return undefined;
		});
		renderPanel();

		expect(
			(await screen.findByTestId("legacy-course-note")).textContent,
		).toContain(
			"Khóa đề xuất trước đó: Giao tiếp 2 — chọn khóa từ danh mục hiện tại để cập nhật.",
		);

		const select = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(select.disabled).toBe(false));
		fireEvent.change(select, { target: { value: "course-comm-1" } });
		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));

		await waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith(
				"Khóa học đã bị ẩn, vui lòng chọn khóa đang hoạt động.",
			),
		);
	});
});

describe("PlacementSubmissionPanel — PDF result export", () => {
	function makeGradedSub(
		overrides: Partial<PlacementSubmissionDetail> = {},
	): PlacementSubmissionDetail {
		return makeSub({
			status: "graded",
			gradedAt: "2026-11-15T10:00:00.000Z",
			writingRubric: { task: 6, coherence: 6.5, lexical: 6, grammar: 6 },
			writingScore: 6,
			speakingRubric: {
				fluency: 6.5,
				lexical: 6,
				grammar: 6,
				pronunciation: 6.5,
			},
			speakingScore: 6.5,
			teacherFeedback: "Nhận xét đã lưu.",
			writingErrors: [],
			speakingErrors: [],
			resultUrl: "https://example.test/placement-test/results/tok123",
			resultEmailStatus: "skipped",
			...overrides,
		});
	}

	it("hides placement-result-pdf and placement-result-link when submission is pending (gradedAt is null)", async () => {
		stubFetch((url, method) =>
			isGet(url, method) ? makeSub({ gradedAt: null }) : undefined,
		);
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		expect(screen.queryByTestId("placement-result-pdf")).toBeNull();
		expect(screen.queryByTestId("placement-result-link")).toBeNull();
		expect(screen.getByTestId("save-placement-grade-btn").textContent).toBe(
			"Chốt kết quả & gửi học viên",
		);
	});

	it("renders placement-result-pdf for legacy graded submission even when resultUrl is null", async () => {
		exportPdfMock.mockResolvedValue(undefined);
		const legacySub = makeSub({
			status: "graded",
			gradedAt: "2026-11-10T10:00:00.000Z",
			writingRubric: { ct: 4, or: 4, lg: 3 },
			writingScore: 11,
			speakingRubric: { gv: 4, dm: 4, pr: 4, ic: 5 },
			speakingScore: 17,
			writingErrors: [],
			speakingErrors: [],
			resultUrl: null,
			resultEmailStatus: "skipped",
		});
		stubFetch((url, method) => (isGet(url, method) ? legacySub : undefined));
		renderPanel();

		const pdfCard = await screen.findByTestId("placement-result-pdf");
		expect(pdfCard.textContent).toContain("Phiếu kết quả cho học viên (PDF)");
		expect(screen.queryByTestId("placement-result-link")).toBeNull();
		expect(screen.getByTestId("save-placement-grade-btn").textContent).toBe(
			"Cập nhật kết quả đã chốt",
		);
		expect(
			screen.getByTestId("placement-result-email-status").textContent,
		).toBe("Học viên không có email — hãy tải phiếu PDF gửi qua Zalo.");

		fireEvent.click(screen.getByTestId("export-result-pdf-btn"));
		await waitFor(() => expect(exportPdfMock).toHaveBeenCalledWith(legacySub));
	});

	it("manages pending state, double-click guard, success toast, and error recovery on export click", async () => {
		let resolveExport: (() => void) | undefined;
		exportPdfMock.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveExport = resolve;
				}),
		);
		const graded = makeGradedSub({ resultEmailStatus: "sent" });
		stubFetch((url, method) => (isGet(url, method) ? graded : undefined));
		renderPanel();

		const exportBtn = (await screen.findByTestId(
			"export-result-pdf-btn",
		)) as HTMLButtonElement;
		expect(
			screen.getByTestId("placement-result-email-status").textContent,
		).toBe("Đã gửi email kết quả cho học viên.");
		expect(exportBtn.disabled).toBe(false);
		expect(exportBtn.getAttribute("aria-busy")).toBe("false");

		// Click once + double-click while pending: only 1 export call
		fireEvent.click(exportBtn);
		fireEvent.click(exportBtn);

		await waitFor(() => expect(exportPdfMock).toHaveBeenCalledTimes(1));
		expect(exportPdfMock).toHaveBeenCalledWith(graded);
		expect(exportBtn.disabled).toBe(true);
		expect(exportBtn.getAttribute("aria-busy")).toBe("true");
		expect(exportBtn.textContent).toContain("Đang tạo file PDF...");

		// Resolve export -> success toast & reset button state
		await act(async () => {
			resolveExport?.();
		});
		await waitFor(() => expect(exportBtn.disabled).toBe(false));
		expect(exportBtn.getAttribute("aria-busy")).toBe("false");
		expect(exportBtn.textContent).toContain("Tải phiếu kết quả (PDF)");
		expect(toastMock.success).toHaveBeenCalledWith("Đã tải phiếu kết quả PDF.");

		// Reject export -> error toast & reset button state
		exportPdfMock.mockRejectedValueOnce(new Error("pdf failure"));
		fireEvent.click(exportBtn);
		await waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith(
				"Không thể tạo file PDF. Vui lòng thử lại.",
			),
		);
		expect(exportBtn.disabled).toBe(false);
		expect(exportBtn.getAttribute("aria-busy")).toBe("false");
	});

	it("shows dirty warning after editing graded submission and still exports saved server submission", async () => {
		exportPdfMock.mockResolvedValue(undefined);
		const graded = makeGradedSub();
		stubFetch((url, method) => (isGet(url, method) ? graded : undefined));
		renderPanel();

		await screen.findByTestId("placement-result-pdf");
		expect(screen.queryByTestId("placement-pdf-dirty-warning")).toBeNull();

		// Edit teacher feedback -> dirty becomes true
		const feedbackInput = screen.getByLabelText(
			"Nhận xét bài kiểm tra đầu vào",
		) as HTMLTextAreaElement;
		fireEvent.change(feedbackInput, {
			target: { value: "Nhận xét nháp chưa lưu" },
		});

		const warning = screen.getByTestId("placement-pdf-dirty-warning");
		expect(warning.getAttribute("role")).toBe("note");
		expect(warning.textContent).toContain("Bạn có thay đổi chưa lưu");

		// Also edit a band score -> warning remains, export still passes saved server submission
		setBandInput("writing-overall-input", "7.5");
		fireEvent.click(screen.getByTestId("export-result-pdf-btn"));

		await waitFor(() => expect(exportPdfMock).toHaveBeenCalledTimes(1));
		expect(exportPdfMock).toHaveBeenCalledWith(graded);
		expect(exportPdfMock.mock.calls[0]?.[0]?.teacherFeedback).toBe(
			"Nhận xét đã lưu.",
		);
		expect(exportPdfMock.mock.calls[0]?.[0]?.writingScore).toBe(6);
	});

	it("renders placement-result-pdf and exports PDF for studentId subject", async () => {
		exportPdfMock.mockResolvedValue(undefined);
		const studentSub = makeGradedSub({
			leadId: null,
			studentId: "st-pdf-1",
			speakingStatus: "skipped",
			resultUrl: null,
			resultEmailStatus: "skipped",
		});
		stubFetch((url, method) =>
			url.endsWith("/api/students/st-pdf-1/placement-submission") &&
			method === "GET"
				? studentSub
				: undefined,
		);
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={client}>
				<PlacementSubmissionPanel studentId="st-pdf-1" />
			</QueryClientProvider>,
		);

		const pdfCard = await screen.findByTestId("placement-result-pdf");
		expect(pdfCard.textContent).toContain("Phiếu kết quả cho học viên (PDF)");
		expect(screen.queryByTestId("placement-result-link")).toBeNull();

		fireEvent.click(screen.getByTestId("export-result-pdf-btn"));
		await waitFor(() => expect(exportPdfMock).toHaveBeenCalledWith(studentSub));
		expect(toastMock.success).toHaveBeenCalledWith("Đã tải phiếu kết quả PDF.");
	});
});

describe("PlacementSubmissionPanel — synced criterion colors & per-criterion comments", () => {
	it("applies synced --class-* accent/border styles to the 4 criterion sliders while keeping overall sliders neutral", async () => {
		stubFetch((url, method) => (isGet(url, method) ? DRAFTED : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		const writingExpected = [
			["task", "border-l-class-3", "accent-class-3"],
			["coherence", "border-l-class-4", "accent-class-4"],
			["lexical", "border-l-class-1", "accent-class-1"],
			["grammar", "border-l-class-5", "accent-class-5"],
		] as const;
		for (const [key, borderCls, accentCls] of writingExpected) {
			const field = screen.getByTestId(`writing-${key}-field`);
			expect(field.className).toContain("border-l-4");
			expect(field.className).toContain(borderCls);
			expect(field.dataset.criterionKey).toBe(key);
			const slider = document.getElementById(
				`writing-${key}-slider`,
			) as HTMLInputElement;
			expect(slider.className).toContain(accentCls);
		}
		const writingOverallSlider = document.getElementById(
			"writing-overall-slider",
		) as HTMLInputElement;
		expect(writingOverallSlider.className).not.toMatch(/accent-class-/);

		const speakingExpected = [
			["fluency", "border-l-class-4", "accent-class-4"],
			["lexical", "border-l-class-1", "accent-class-1"],
			["grammar", "border-l-class-5", "accent-class-5"],
			["pronunciation", "border-l-class-2", "accent-class-2"],
		] as const;
		for (const [key, borderCls, accentCls] of speakingExpected) {
			const field = screen.getByTestId(`speaking-${key}-field`);
			expect(field.className).toContain("border-l-4");
			expect(field.className).toContain(borderCls);
			expect(field.dataset.criterionKey).toBe(key);
			const slider = document.getElementById(
				`speaking-${key}-slider`,
			) as HTMLInputElement;
			expect(slider.className).toContain(accentCls);
		}
		const speakingOverallSlider = document.getElementById(
			"speaking-overall-slider",
		) as HTMLInputElement;
		expect(speakingOverallSlider.className).not.toMatch(/accent-class-/);
	});

	it("hydrates per-criterion comments, marks dirty on edit, submits trimmed values, and keeps Zalo & teacherFeedback unchanged", async () => {
		let patchBody: Record<string, unknown> | null = null;
		const savedSub = makeSub({
			status: "graded",
			gradedAt: "2026-11-15T10:00:00.000Z",
			writingRubric: { task: 6, coherence: 6.5, lexical: 6, grammar: 6 },
			writingScore: 6,
			writingCriterionComments: {
				task: "Đủ ý chính.",
				coherence: "",
				lexical: "Dùng từ ổn.",
				grammar: "",
			},
			speakingRubric: {
				fluency: 6.5,
				lexical: 6,
				grammar: 6,
				pronunciation: 6.5,
			},
			speakingScore: 6.5,
			speakingCriterionComments: {
				fluency: "Nói đều nhịp.",
				lexical: "",
				grammar: "",
				pronunciation: "Chú ý âm cuối.",
			},
			teacherFeedback: "Tổng quan tốt.",
			finalCourseId: "course-ielts-1",
			finalDisplayCourse: "IELTS - Foundation",
			writingErrors: [],
			speakingErrors: [],
		});
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return savedSub;
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				patchBody = body as Record<string, unknown>;
				return {
					...savedSub,
					gradedAt: "2026-11-15T12:00:00.000Z",
				};
			}
			return undefined;
		});
		renderPanel();

		const taskComment = (await screen.findByTestId(
			"writing-task-comment",
		)) as HTMLTextAreaElement;
		expect(taskComment.value).toBe("Đủ ý chính.");
		expect(taskComment.rows).toBe(2);
		expect(taskComment.maxLength).toBe(1000);
		expect(
			(screen.getByTestId("writing-lexical-comment") as HTMLTextAreaElement)
				.value,
		).toBe("Dùng từ ổn.");
		expect(
			(screen.getByTestId("speaking-fluency-comment") as HTMLTextAreaElement)
				.value,
		).toBe("Nói đều nhịp.");
		expect(
			(
				screen.getByTestId(
					"speaking-pronunciation-comment",
				) as HTMLTextAreaElement
			).value,
		).toBe("Chú ý âm cuối.");
		expect(screen.queryByTestId("placement-pdf-dirty-warning")).toBeNull();

		// Editing a criterion comment marks dirty -> triggers PDF dirty warning
		fireEvent.change(taskComment, {
			target: { value: "  Đủ ý chính, nên thêm ví dụ cụ thể.  " },
		});
		fireEvent.click(screen.getByTestId("speaking-grammar-add-comment"));
		fireEvent.change(screen.getByTestId("speaking-grammar-comment"), {
			target: { value: "  Cần luyện thì quá khứ.  " },
		});
		expect(screen.getByTestId("placement-pdf-dirty-warning")).toBeTruthy();

		// Zalo text stays unchanged (does not leak per-criterion comments; keeps teacherFeedback)
		const localClipboardWrite = vi
			.fn<(text: string) => Promise<void>>()
			.mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: localClipboardWrite },
		});
		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		await waitFor(() => expect(localClipboardWrite).toHaveBeenCalled());
		const copiedZalo = String(localClipboardWrite.mock.lastCall?.[0] ?? "");
		expect(copiedZalo).toContain("Tổng quan tốt.");
		expect(copiedZalo).not.toContain("nên thêm ví dụ cụ thể");

		// Save sends trimmed per-criterion comments
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));

		await waitFor(() => expect(patchBody).not.toBeNull());
		const sent = patchBody as unknown as Record<string, unknown>;
		expect(sent.writingCriterionComments).toEqual({
			task: "Đủ ý chính, nên thêm ví dụ cụ thể.",
			coherence: "",
			lexical: "Dùng từ ổn.",
			grammar: "",
		});
		expect(sent.speakingCriterionComments).toEqual({
			fluency: "Nói đều nhịp.",
			lexical: "",
			grammar: "Cần luyện thì quá khứ.",
			pronunciation: "Chú ý âm cuối.",
		});
		expect(sent.teacherFeedback).toBe("Tổng quan tốt.");
	});

	it("omits speaking criterion comments when includeSpeaking is unchecked and preserves comments on applyAiDraft", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let server = makeSub({ aiStatus: "processing" });
		let patchBody: Record<string, unknown> | null = null;
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return server;
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				patchBody = body as Record<string, unknown>;
				return {
					...server,
					status: "graded",
					gradedAt: "2026-11-16T09:00:00.000Z",
				};
			}
			return undefined;
		});
		renderPanel();
		await screen.findByTestId("placement-ai-status");

		fireEvent.click(screen.getByTestId("writing-coherence-add-comment"));
		const writingCoherenceComment = screen.getByTestId(
			"writing-coherence-comment",
		) as HTMLTextAreaElement;
		fireEvent.change(writingCoherenceComment, {
			target: { value: "  Liên kết đoạn ổn.  " },
		});
		fireEvent.click(screen.getByTestId("speaking-fluency-add-comment"));
		fireEvent.change(screen.getByTestId("speaking-fluency-comment"), {
			target: { value: "Ghi chú speaking nháp" },
		});

		// AI draft arrives while editing -> applyAiDraft keeps criterion comments intact
		server = DRAFTED;
		await act(async () => {
			await vi.advanceTimersByTimeAsync(PLACEMENT_AI_POLL_MS + 50);
		});
		await waitFor(() =>
			expect(screen.getByTestId("placement-ai-apply-draft-btn")).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("placement-ai-apply-draft-btn"));
		expect(writingCoherenceComment.value).toBe("  Liên kết đoạn ổn.  ");

		// Uncheck Speaking -> hides Speaking comment textareas and submits speakingCriterionComments: null
		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(screen.queryByTestId("speaking-fluency-comment")).toBeNull();

		setBandInput("writing-task-input", "6.5");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6.5");
		setBandInput("writing-grammar-input", "6.5");
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.change(courseSelect, { target: { value: "course-ielts-1" } });

		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));
		await waitFor(() => expect(patchBody).not.toBeNull());
		const sent = patchBody as unknown as Record<string, unknown>;
		expect(sent.writingCriterionComments).toEqual({
			task: "",
			coherence: "Liên kết đoạn ổn.",
			lexical: "",
			grammar: "",
		});
		expect(sent.speakingCriterionComments).toBeNull();
	});
});

describe("PlacementSubmissionPanel — Tổng quan kết quả (redesign #1081)", () => {
	const ITEMS: PlacementSubmissionDetail["objective"]["items"] = [
		{
			id: "L01",
			section: "listening",
			type: "mcq",
			level: "A1",
			prompt: "q1",
			expected: 0,
			studentAnswer: 0,
			correct: true,
		},
		{
			id: "G01",
			section: "vocab-grammar",
			type: "mcq",
			level: "A2",
			prompt: "q2",
			expected: 2,
			studentAnswer: 1,
			correct: false,
		},
		{
			id: "R01",
			section: "reading",
			type: "gap",
			level: "B1",
			prompt: "q3",
			expected: ["went"],
			studentAnswer: null,
			correct: false,
		},
	];

	function stubObjective(
		overrides: Partial<PlacementSubmissionDetail["objective"]> = {},
	) {
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({ objective: { ...makeSub().objective, ...overrides } })
				: undefined,
		);
	}

	/** jsdom không đổi `open` khi bấm `<summary>`. */
	function openAnswers() {
		(
			screen.getByTestId("placement-answers-details") as HTMLDetailsElement
		).open = true;
	}

	it("Tổng quan kết quả: 6 tile + dòng trung bình 3 phần + chip CEFR", async () => {
		stubObjective({
			byLevel: [{ level: "A1", correct: 3, total: 5, pct: 60 }],
		});
		renderPanel();
		const panel = await screen.findByTestId("placement-submission-panel");
		expect(panel.textContent).toContain("Tổng quan kết quả");
		expect(
			within(screen.getByTestId("placement-overview-tiles")).getAllByTestId(
				/^placement-tile-(?!bar)/,
			),
		).toHaveLength(6);
		expect(
			screen.getByTestId("placement-tile-listening").textContent,
		).toContain("Listening");
		expect(
			screen.getByTestId("placement-tile-listening").textContent,
		).toContain("80%");
		expect(
			screen.getByTestId("placement-tile-listening").textContent,
		).toContain("8/10 câu đúng");
		expect(
			screen.getByTestId("placement-tile-vocab-grammar").textContent,
		).toContain("Grammar & Vocab");
		expect(
			screen.getByTestId("placement-tile-vocab-grammar").textContent,
		).toContain("60%");
		expect(
			screen.getByTestId("placement-tile-vocab-grammar").textContent,
		).toContain("6/10 câu đúng");
		expect(screen.getByTestId("placement-tile-reading").textContent).toContain(
			"70%",
		);
		expect(screen.getByTestId("placement-tile-reading").textContent).toContain(
			"7/10 câu đúng",
		);
		expect(screen.getByTestId("placement-tile-writing").textContent).toContain(
			"—",
		);
		expect(screen.getByTestId("placement-tile-writing").textContent).toContain(
			"Chưa chấm",
		);
		expect(screen.getByTestId("placement-tile-speaking").textContent).toContain(
			"—",
		);
		expect(screen.getByTestId("placement-tile-speaking").textContent).toContain(
			"Chưa chấm",
		);
		expect(
			screen.getByTestId("placement-tile-speaking").textContent,
		).not.toContain("Không tính điểm");
		const cefrTile = screen.getByTestId("placement-tile-cefr");
		expect(cefrTile.textContent).toContain("CEFR đề xuất");
		expect(cefrTile.textContent).toContain("B1");
		expect(cefrTile.textContent).toContain("Tổng 70%");
		expect(cefrTile.className).toContain("border-primary");
		const listeningBar = screen.getByTestId("placement-tile-bar-listening");
		expect(listeningBar.getAttribute("style")).toContain("scaleX(0.8)");
		expect(listeningBar.parentElement?.getAttribute("aria-hidden")).toBe(
			"true",
		);
		expect(screen.getByTestId("placement-objective-average").textContent).toBe(
			"Trung bình 3 phần tự chấm: 21/30 câu (70%)",
		);
		const levelList = screen.getByLabelText("Tỉ lệ đúng theo cấp độ CEFR");
		expect(levelList.textContent).toContain("A1");
		expect(levelList.textContent).toContain("3/5 · 60%");
	});

	it("Tile Writing/Speaking phản ánh band; dòng trung bình 3 phần không đổi theo điểm W/S", async () => {
		stubObjective();
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		setBandInput("writing-task-input", "6");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6");
		setBandInput("writing-grammar-input", "6.5");

		expect(screen.getByTestId("placement-tile-writing").textContent).toContain(
			"6.5",
		);
		expect(screen.getByTestId("placement-tile-writing").textContent).toContain(
			"IELTS band",
		);
		expect(
			screen.getByTestId("placement-tile-bar-writing").getAttribute("style"),
		).toContain("scaleX(0.72)");
		// Trung bình tất cả kỹ năng có điểm (80+60+70+72.2)/4 → 71%.
		expect(screen.getByTestId("placement-tile-cefr").textContent).toContain(
			"Tổng 71%",
		);
		// Dòng 3 phần tự chấm chỉ tính 21/30, không bị kéo theo điểm Writing.
		expect(screen.getByTestId("placement-objective-average").textContent).toBe(
			"Trung bình 3 phần tự chấm: 21/30 câu (70%)",
		);

		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(screen.getByTestId("placement-tile-speaking").textContent).toContain(
			"Không tính điểm",
		);
	});

	it("Bảng đáp án: đếm câu sai, lọc Chỉ câu sai / Tất cả", async () => {
		stubObjective({ items: ITEMS });
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		expect(screen.getByTestId("placement-answers-summary").textContent).toBe(
			"Xem chi tiết 3 câu hỏi & đáp án đã chọn",
		);
		expect(screen.getByTestId("placement-wrong-count").textContent).toBe(
			"2 câu sai",
		);

		openAnswers();
		const rows = screen.getAllByTestId("placement-answer-row");
		expect(rows).toHaveLength(3);
		const wrong = rows[1]?.querySelector(".text-verdict-wrong");
		expect(wrong?.textContent).toBe("Sai");
		expect(wrong?.querySelector("svg")).not.toBeNull();
		expect(rows[0]?.querySelector(".text-verdict-correct")?.textContent).toBe(
			"Đúng",
		);
		expect(rows[2]?.textContent).toContain("(bỏ trống)");

		fireEvent.click(screen.getByRole("button", { name: "Chỉ câu sai" }));
		const wrongRows = screen.getAllByTestId("placement-answer-row");
		expect(wrongRows.map((row) => row.textContent).join("|")).toContain("G01");
		expect(wrongRows.map((row) => row.textContent).join("|")).toContain("R01");
		expect(wrongRows).toHaveLength(2);
		expect(
			screen
				.getByRole("button", { name: "Chỉ câu sai" })
				.getAttribute("aria-pressed"),
		).toBe("true");
		expect(
			screen
				.getByRole("button", { name: "Tất cả" })
				.getAttribute("aria-pressed"),
		).toBe("false");

		fireEvent.click(screen.getByRole("button", { name: "Tất cả" }));
		expect(screen.getAllByTestId("placement-answer-row")).toHaveLength(3);
	});

	it("Chip lọc có badge đếm aria-hidden", async () => {
		stubObjective({ items: ITEMS });
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		openAnswers();
		const group = screen.getByRole("group", { name: "Lọc câu hỏi" });
		const buttons = within(group).getAllByRole("button");
		expect(buttons.map((button) => button.textContent)).toEqual([
			"Tất cả3",
			"Chỉ câu sai2",
		]);
		for (const badge of buttons.map((button) =>
			button.querySelector("[aria-hidden='true']"),
		)) {
			expect(badge?.textContent).toMatch(/^\d+$/);
		}
	});
});

describe("PlacementSubmissionPanel — khối Writing/Speaking (redesign #1081)", () => {
	async function renderReady() {
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
	}

	it("Heading khối kỹ năng: Phần 4 Writing / Phần 5 Speaking + số từ", async () => {
		await renderReady();
		expect(
			screen.getByTestId("placement-writing-heading").textContent,
		).toContain("Phần 4");
		expect(
			screen.getByTestId("placement-writing-heading").textContent,
		).toContain("Writing");
		expect(
			screen.getByTestId("placement-speaking-heading").textContent,
		).toContain("Phần 5");
		expect(
			screen.getByTestId("placement-speaking-heading").textContent,
		).toContain("Speaking");
		expect(screen.getByTestId("placement-writing-word-count").textContent).toBe(
			"7 từ",
		);
	});

	it("Header rubric đếm tiêu chí đã nhập", async () => {
		await renderReady();
		expect(
			screen.getByTestId("placement-writing-rubric-filled").textContent,
		).toBe("Đã nhập 0/4");
		expect(
			screen.getByTestId("placement-speaking-rubric-filled").textContent,
		).toBe("Đã nhập 0/4");
		setBandInput("writing-task-input", "6");
		setBandInput("writing-coherence-input", "6.5");
		expect(
			screen.getByTestId("placement-writing-rubric-filled").textContent,
		).toBe("Đã nhập 2/4");
	});

	it("Badge band Writing/Speaking", async () => {
		await renderReady();
		const badge = screen.getByTestId("placement-writing-band-badge");
		expect(badge.textContent).toBe("Chưa chấm");
		expect(badge.className).not.toContain("bg-primary");
		expect(
			screen.getByTestId("placement-speaking-band-badge").textContent,
		).toBe("Chưa chấm");

		setBandInput("writing-task-input", "6");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6");
		setBandInput("writing-grammar-input", "6.5");
		expect(screen.getByTestId("placement-writing-band-badge").textContent).toBe(
			"Band 6.5/9 • 72%",
		);
		expect(
			screen.getByTestId("placement-writing-band-badge").className,
		).toContain("bg-primary");

		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(
			screen.getByTestId("placement-speaking-band-badge").textContent,
		).toBe("Không tính");
	});

	it("Nhận xét tiêu chí ẩn sau nút Thêm nhận xét", async () => {
		await renderReady();
		expect(screen.queryByTestId("writing-task-comment")).toBeNull();
		const addButton = screen.getByTestId("writing-task-add-comment");
		expect(addButton.getAttribute("aria-expanded")).toBe("false");
		expect(addButton.getAttribute("aria-controls")).toBe(
			"writing-task-comment",
		);
		expect(addButton.textContent).toContain("Thêm nhận xét");

		fireEvent.click(addButton);
		const textarea = screen.getByTestId(
			"writing-task-comment",
		) as HTMLTextAreaElement;
		expect(document.activeElement).toBe(textarea);
		expect(screen.queryByTestId("writing-task-add-comment")).toBeNull();

		fireEvent.change(textarea, { target: { value: "Đủ ý." } });
		expect(screen.getByTestId("writing-task-comment")).toBeTruthy();

		fireEvent.change(textarea, { target: { value: "" } });
		expect(screen.getByTestId("writing-task-comment")).toBeTruthy();
		fireEvent.blur(textarea);
		// Đóng hoãn tới khi kết thúc cú click/phím để không nhảy layout giữa mousedown–mouseup.
		expect(screen.getByTestId("writing-task-comment")).toBeTruthy();
		fireEvent.pointerUp(document.body);
		expect(screen.queryByTestId("writing-task-comment")).toBeNull();
		expect(screen.getByTestId("writing-task-add-comment")).toBeTruthy();
	});

	it("Nhận xét đã lưu khác rỗng mở sẵn textarea; xóa chữ không tự thu gọn giữa lúc gõ", async () => {
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({
						writingCriterionComments: {
							task: "Đủ ý chính.",
							coherence: "",
							lexical: "",
							grammar: "",
						},
					})
				: undefined,
		);
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		const taskComment = screen.getByTestId(
			"writing-task-comment",
		) as HTMLTextAreaElement;
		expect(taskComment.value).toBe("Đủ ý chính.");
		expect(screen.queryByTestId("writing-task-add-comment")).toBeNull();
		expect(screen.getByTestId("writing-coherence-add-comment")).toBeTruthy();

		// focus thật (fireEvent.focus chỉ bắn sự kiện, không đổi document.activeElement).
		taskComment.focus();
		fireEvent.change(taskComment, { target: { value: "" } });
		expect(screen.getByTestId("writing-task-comment")).toBe(taskComment);
		expect(document.activeElement).toBe(taskComment);

		fireEvent.blur(taskComment);
		expect(screen.getByTestId("writing-task-comment")).toBe(taskComment);
		fireEvent.keyDown(document.body, { key: "Tab" });
		expect(screen.queryByTestId("writing-task-comment")).toBeNull();
		expect(screen.getByTestId("writing-task-add-comment")).toBeTruthy();
	});

	it("Blur rồi focus lại trước pointerUp → hủy đóng, textarea vẫn còn", async () => {
		await renderReady();
		fireEvent.click(screen.getByTestId("writing-task-add-comment"));
		const textarea = screen.getByTestId(
			"writing-task-comment",
		) as HTMLTextAreaElement;
		fireEvent.blur(textarea);
		fireEvent.focus(textarea);
		fireEvent.pointerUp(document.body);
		expect(screen.getByTestId("writing-task-comment")).toBe(textarea);
		expect(screen.queryByTestId("writing-task-add-comment")).toBeNull();
	});

	it("Bỏ tính điểm Speaking hiện ghi chú và ẩn rubric", async () => {
		await renderReady();
		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(
			screen
				.getByTestId("placement-speaking-off-note")
				.textContent?.startsWith("Speaking không được tính vào kết quả."),
		).toBe(true);
		expect(screen.queryByTestId("speaking-fluency-input")).toBeNull();

		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(screen.queryByTestId("placement-speaking-off-note")).toBeNull();
		expect(screen.getByTestId("speaking-fluency-input")).toBeTruthy();
	});
});

describe("PlacementSubmissionPanel — kết quả, thanh hành động & vỏ (redesign #1081)", () => {
	async function renderReady() {
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
	}

	function checklistTexts() {
		return within(screen.getByTestId("placement-grading-checklist"))
			.getAllByRole("listitem")
			.map((item) => item.textContent);
	}

	async function selectCourse() {
		const courseSelect = (await screen.findByTestId(
			"placement-course-select",
		)) as HTMLSelectElement;
		await waitFor(() => expect(courseSelect.disabled).toBe(false));
		fireEvent.change(courseSelect, { target: { value: "course-ielts-1" } });
	}

	function fillWritingRubric() {
		setBandInput("writing-task-input", "6");
		setBandInput("writing-coherence-input", "6.5");
		setBandInput("writing-lexical-input", "6");
		setBandInput("writing-grammar-input", "6.5");
	}

	it("Checklist tiến độ chấm", async () => {
		await renderReady();
		const checklist = screen.getByTestId("placement-grading-checklist");
		expect(checklist.getAttribute("aria-label")).toBe("Tiến độ chấm");
		expect(checklistTexts()).toEqual([
			"Writing 0/4(chưa xong)",
			"Speaking 0/4(chưa xong)",
			"Khóa học(chưa xong)",
		]);

		fillWritingRubric();
		expect(checklistTexts()[0]).toBe("Writing 4/4(đã xong)");
		expect(
			within(checklist)
				.getAllByRole("listitem")[0]
				?.querySelector("svg")
				?.getAttribute("class"),
		).toContain("text-success");

		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		expect(checklistTexts()[1]).toBe("Speaking không tính(đã xong)");

		await selectCourse();
		expect(checklistTexts()[2]).toBe("Khóa học(đã xong)");
	});

	it("Chấm dirty trong checklist", async () => {
		let server = makeSub();
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return server;
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				server = {
					...server,
					status: "graded",
					gradedAt: "2026-11-15T10:00:00.000Z",
					finalCourseId: (body as { courseId: string }).courseId,
					writingRubric: (body as { writingRubric: unknown })
						.writingRubric as PlacementSubmissionDetail["writingRubric"],
					writingScore: (body as { writingScore: number }).writingScore,
				};
				return server;
			}
			return undefined;
		});
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		expect(checklistTexts().join("|")).not.toContain("Có thay đổi chưa lưu");

		setBandInput("writing-task-input", "6");
		expect(checklistTexts()).toContain("Có thay đổi chưa lưu");

		fillWritingRubric();
		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		await selectCourse();
		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));
		await screen.findByTestId("placement-result-pdf");
		await waitFor(() =>
			expect(checklistTexts().join("|")).not.toContain("Có thay đổi chưa lưu"),
		);
	});

	it("Lưu xong re-hydrate → nhận xét trống đang mở thu gọn về trạng thái canonical", async () => {
		let server = makeSub();
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return server;
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				// body là JSON stub theo đúng shape PATCH mà panel gửi.
				const patch = body as {
					courseId: string;
					writingRubric: PlacementSubmissionDetail["writingRubric"];
					writingScore: number;
				};
				server = {
					...server,
					status: "graded",
					gradedAt: "2026-11-15T10:00:00.000Z",
					finalCourseId: patch.courseId,
					writingRubric: patch.writingRubric,
					writingScore: patch.writingScore,
				};
				return server;
			}
			return undefined;
		});
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		fillWritingRubric();
		fireEvent.click(screen.getByTestId("toggle-speaking-grading"));
		// Mở nhận xét trống (chưa gõ gì) rồi lưu: sau re-hydrate từ server (`""`),
		// textarea phải đóng và nút Thêm nhận xét trở lại.
		fireEvent.click(screen.getByTestId("writing-task-add-comment"));
		expect(screen.getByTestId("writing-task-comment")).toBeTruthy();
		await selectCourse();
		fireEvent.click(screen.getByTestId("save-placement-grade-btn"));
		await screen.findByTestId("placement-result-pdf");
		await waitFor(() =>
			expect(screen.queryByTestId("writing-task-comment")).toBeNull(),
		);
		expect(screen.getByTestId("writing-task-add-comment")).toBeTruthy();
	});

	it("Header: tiêu đề, chip version, pill trạng thái", async () => {
		await renderReady();
		expect(
			screen.getByRole("heading", {
				level: 4,
				name: "Bài kiểm tra đầu vào 5 kỹ năng",
			}),
		).toBeTruthy();
		expect(screen.getByTestId("placement-version-chip").textContent).toBe("v2");
		const status = screen.getByTestId("placement-status");
		expect(status.textContent).toBe("Chờ chấm W&S");
		expect(status.querySelector(".bg-warn")).not.toBeNull();

		cleanup();
		stubFetch((url, method) =>
			isGet(url, method)
				? makeSub({ status: "graded", gradedAt: "2026-11-15T10:00:00.000Z" })
				: undefined,
		);
		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		const gradedStatus = screen.getByTestId("placement-status");
		expect(gradedStatus.textContent).toBe("Đã chấm");
		expect(gradedStatus.querySelector(".bg-success")).not.toBeNull();
	});

	it("Bộ đếm nhận xét", async () => {
		await renderReady();
		const count = screen.getByTestId("placement-feedback-count");
		expect(count.textContent).toBe("0/2000");
		expect(count.getAttribute("aria-hidden")).toBe("true");
		fireEvent.change(screen.getByLabelText("Nhận xét bài kiểm tra đầu vào"), {
			target: { value: "Nói khá trôi chảy." },
		});
		expect(screen.getByTestId("placement-feedback-count").textContent).toBe(
			"18/2000",
		);
	});

	it("Khối Kết quả & xếp lớp", async () => {
		await renderReady();
		expect(
			screen.getByRole("heading", { name: "Kết quả & xếp lớp" }),
		).toBeTruthy();
		expect(screen.getByTestId("final-band-preview").textContent).toBe(
			"B1 (70%)",
		);
		const feedback = screen.getByLabelText("Nhận xét bài kiểm tra đầu vào");
		const helpId = feedback.getAttribute("aria-describedby") ?? "";
		expect(helpId).not.toBe("");
		expect(document.getElementById(helpId)?.textContent).toBe(
			"Sẽ kèm vào tin nhắn Zalo và phiếu kết quả.",
		);
	});

	it("Thanh hành động sticky", async () => {
		await renderReady();
		const bar = screen.getByTestId("placement-grading-action-bar");
		expect(bar.className).toContain("sticky");
		expect(bar.className).toContain("bottom-2");
		expect(within(bar).getByTestId("copy-zalo-result-btn")).toBeTruthy();
		expect(within(bar).getByTestId("save-placement-grade-btn")).toBeTruthy();
		expect(within(bar).getByTestId("save-placement-grade-hint")).toBeTruthy();
	});

	it("Writing Collapsible Prompt Card: hiển thị mặc định promptTitle, promptBody, minWords và thu gọn/mở rộng hoạt động (LMS-FB-17)", async () => {
		const sub = makeSub({
			snapshot: {
				version: 2,
				bands: [BAND],
				parts: [
					{ id: "listening", title: "Listening", clips: [] },
					{ id: "vocab-grammar", title: "G&V", questions: [] },
					{ id: "reading", title: "Reading", passages: [] },
					{
						id: "writing",
						title: "Writing",
						promptTitle: "Email to a friend",
						promptBody: "Invite your friend to a weekend picnic in the park.",
						minWords: 80,
						maxWords: 120,
					},
					{ id: "speaking", title: "Speaking", tasks: [] },
				],
			},
		});
		stubFetch((url, method) => (isGet(url, method) ? sub : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		const card = screen.getByTestId("placement-writing-prompt-card");
		expect(
			within(card).getByTestId("placement-writing-prompt-title").textContent,
		).toBe("Email to a friend");
		expect(
			within(card).getByTestId("placement-writing-prompt-text").textContent,
		).toBe("Invite your friend to a weekend picnic in the park.");
		expect(
			within(card).getByTestId("placement-writing-prompt-min-words")
				.textContent,
		).toContain("Tối thiểu 80 từ");

		const toggleBtn = within(card).getByTestId(
			"placement-writing-prompt-toggle",
		);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");

		// Thu gọn
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByTestId("placement-writing-prompt-body")).toBeNull();

		// Mở rộng lại
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(
			within(card).getByTestId("placement-writing-prompt-title").textContent,
		).toBe("Email to a friend");
	});

	it("Writing Collapsible Prompt Card: hiển thị fallback khi snapshot cũ không có đề bài (LMS-FB-17)", async () => {
		const sub = makeSub({
			snapshot: {
				version: 1,
				bands: [BAND],
				parts: [
					{ id: "listening", title: "Listening", clips: [] },
					{ id: "vocab-grammar", title: "G&V", questions: [] },
					{ id: "reading", title: "Reading", passages: [] },
					{
						id: "writing",
						title: "Writing",
						promptTitle: "",
						promptBody: "   ",
						minWords: 0,
						maxWords: 0,
					},
					{ id: "speaking", title: "Speaking", tasks: [] },
				],
			},
		});
		stubFetch((url, method) => (isGet(url, method) ? sub : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		const card = screen.getByTestId("placement-writing-prompt-card");
		expect(
			within(card).getByTestId("placement-writing-prompt-empty").textContent,
		).toContain("Chưa có nội dung đề bài trong bản ghi");
		expect(
			within(card).queryByTestId("placement-writing-prompt-min-words"),
		).toBeNull();
	});
});

describe("PlacementSubmissionPanel — Auto-Save & Draft Persistence (#1181)", () => {
	it("khôi phục nháp từ submission.draftJson khi mở lại bài chưa chốt", async () => {
		stubFetch((url, method) => {
			if (isGet(url, method)) {
				return makeSub({
					draftVersion: 2,
					draftUpdatedAt: "2026-12-11T06:00:00.000Z",
					draftJson: {
						writingRubric: {
							task: 6.5,
							coherence: 6,
							lexical: null,
							grammar: null,
						},
						writingScore: null,
						teacherFeedback: "Nháp đã lưu từ server",
						courseId: "course-ielts-2",
					},
				});
			}
			return undefined;
		});
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		expect(
			(
				screen.getByLabelText(
					"Nhận xét bài kiểm tra đầu vào",
				) as HTMLTextAreaElement
			).value,
		).toBe("Nháp đã lưu từ server");
		await waitFor(() => {
			expect(
				(screen.getByTestId("placement-course-select") as HTMLSelectElement)
					.value,
			).toBe("course-ielts-2");
		});
	});

	it("tự động lưu nháp sau debounce 1500ms tới PATCH .../placement-submission/draft và cập nhật Save Status Badge", async () => {
		const draftCalls: Array<{ url: string; method: string; body: unknown }> =
			[];
		const sub = makeSub({ draftVersion: 0, draftJson: null });
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return sub;
			if (url.endsWith("/placement-submission/draft") && method === "PATCH") {
				draftCalls.push({ url, method, body });
				const resp: PlacementSubmissionDraftResponse = {
					submissionId: sub.id,
					draftJson: (
						body as { draft: PlacementSubmissionDraftResponse["draftJson"] }
					).draft,
					draftVersion: 1,
					draftUpdatedAt: "2026-12-11T06:30:00.000Z",
				};
				return new Response(JSON.stringify(resp), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return undefined;
		});

		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa có thay đổi",
		);

		vi.useFakeTimers();
		fireEvent.change(screen.getByLabelText("Nhận xét bài kiểm tra đầu vào"), {
			target: { value: "Đang chấm Writing..." },
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa lưu...",
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});

		expect(draftCalls).toHaveLength(1);
		expect(draftCalls[0]?.url).toContain(
			"/api/leads/lead-1/placement-submission/draft",
		);
		expect(draftCalls[0]?.body).toMatchObject({
			expectedDraftVersion: 0,
			draft: expect.objectContaining({
				teacherFeedback: "Đang chấm Writing...",
			}),
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toMatch(
			/Đã lưu lúc \d{2}:\d{2}/,
		);
		// UX bonus: khi nháp đã lưu xong, checklist hiển thị "Đã lưu nháp — chưa chốt điểm" thay vì "Có thay đổi chưa lưu"
		expect(
			screen.getByTestId("placement-grading-checklist").textContent,
		).toContain("Đã lưu nháp — chưa chốt điểm");
		expect(
			screen.getByTestId("placement-grading-checklist").textContent,
		).not.toContain("Có thay đổi chưa lưu");
	});

	it("DEFECT-3: khóa nút Chốt kết quả trong lúc chờ prepareForPublish() và chống double-click", async () => {
		const sub = makeSub({
			id: "sub-flush-lock",
			speakingStatus: "skipped",
			draftVersion: 0,
			draftJson: null,
		});
		const draftDeferred = Promise.withResolvers<Response>();
		let finalGradeCalls = 0;

		stubFetch((url, method) => {
			if (isGet(url, method)) return sub;
			if (url.endsWith("/placement-submission/draft") && method === "PATCH") {
				return draftDeferred.promise;
			}
			if (url.endsWith("/placement-submission") && method === "PATCH") {
				finalGradeCalls += 1;
				return makeSub({
					...sub,
					status: "graded",
					gradedAt: "2026-12-11T06:40:00.000Z",
					finalCourseId: "course-ielts-2",
					draftJson: null,
					draftVersion: 2,
				});
			}
			return undefined;
		});

		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		await waitFor(() => {
			expect(
				(screen.getByTestId("placement-course-select") as HTMLSelectElement)
					.disabled,
			).toBe(false);
		});

		vi.useFakeTimers();
		for (const key of ["task", "coherence", "lexical", "grammar"]) {
			fireEvent.change(screen.getByTestId(`writing-${key}-input`), {
				target: { value: "6.5" },
			});
		}
		fireEvent.change(screen.getByTestId("placement-course-select"), {
			target: { value: "course-ielts-2" },
		});

		// Debounce 1500ms fires -> draft save is now in-flight
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Đang lưu...",
		);

		const saveBtn = screen.getByTestId(
			"save-placement-grade-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(false);

		// Double-click while prepareForPublish() is awaiting in-flight draft save
		fireEvent.click(saveBtn);
		fireEvent.click(saveBtn);
		expect(saveBtn.disabled).toBe(true);
		expect(saveBtn.textContent).toBe("Đang chốt kết quả...");
		expect(finalGradeCalls).toBe(0);

		// Resolve in-flight draft save -> final grade PATCH fires ONCE
		const draftResp: PlacementSubmissionDraftResponse = {
			submissionId: sub.id,
			draftJson: { courseId: "course-ielts-2" },
			draftVersion: 1,
			draftUpdatedAt: "2026-12-11T06:35:00.000Z",
		};
		await act(async () => {
			draftDeferred.resolve(
				new Response(JSON.stringify(draftResp), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(finalGradeCalls).toBe(1);
	});

	it("hiện banner khôi phục khi localStorage mới hơn server và hiện trạng thái xung đột khi nhận 409 DRAFT_VERSION_CONFLICT", async () => {
		const sub = makeSub({
			id: "sub-conflict",
			draftVersion: 1,
			draftUpdatedAt: "2026-12-11T05:00:00.000Z",
			draftJson: { teacherFeedback: "Bản server cũ" },
		});
		writeGradingBackup(
			"placement:sub-conflict",
			{ teacherFeedback: "Bản local mới hơn" },
			1,
			Date.now(),
		);
		stubFetch((url, method) => {
			if (isGet(url, method)) return sub;
			if (url.endsWith("/placement-submission/draft") && method === "PATCH") {
				return new Response(
					JSON.stringify({
						error: PLACEMENT_DRAFT_CONFLICT_CODE,
						code: PLACEMENT_DRAFT_CONFLICT_CODE,
						currentDraftVersion: 2,
						draftUpdatedAt: "2026-12-11T06:00:00.000Z",
					}),
					{
						status: 409,
						headers: { "content-type": "application/json" },
					},
				);
			}
			return undefined;
		});

		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		// Không tự ghi đè âm thầm: input vẫn là bản server cho tới khi bấm Khôi phục
		expect(
			(
				screen.getByLabelText(
					"Nhận xét bài kiểm tra đầu vào",
				) as HTMLTextAreaElement
			).value,
		).toBe("Bản server cũ");
		expect(screen.getByTestId("grading-draft-recovery-banner")).toBeTruthy();

		vi.useFakeTimers();
		fireEvent.click(screen.getByTestId("restore-local-draft-btn"));
		expect(
			(
				screen.getByLabelText(
					"Nhận xét bài kiểm tra đầu vào",
				) as HTMLTextAreaElement
			).value,
		).toBe("Bản local mới hơn");

		// Debounce fires -> hits 409 DRAFT_VERSION_CONFLICT -> shows conflict badge
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Xung đột phiên bản",
		);
		expect(screen.getByTestId("autosave-reload-btn")).toBeTruthy();
	});

	it("tích hợp LMS-FB-17 + LMS-FB-19: thu gọn/mở rộng Prompt Card không kích hoạt auto-save, trong khi chỉnh điểm tổng Writing & lỗi Writing vẫn auto-save đúng", async () => {
		const draftCalls: Array<{ url: string; method: string; body: unknown }> =
			[];
		let version = 0;
		const sub = makeSub({
			id: "sub-prompt-autosave",
			draftVersion: 0,
			draftJson: null,
			aiStatus: "drafted",
			aiDraftedAt: "2026-12-11T05:00:00.000Z",
			aiWriting: {
				errors: [err("w1", "goes", { correction: "went" })],
			},
		});
		stubFetch((url, method, body) => {
			if (isGet(url, method)) return sub;
			if (url.endsWith("/placement-submission/draft") && method === "PATCH") {
				draftCalls.push({ url, method, body });
				version += 1;
				const resp: PlacementSubmissionDraftResponse = {
					submissionId: sub.id,
					draftJson: (
						body as { draft: PlacementSubmissionDraftResponse["draftJson"] }
					).draft,
					draftVersion: version,
					draftUpdatedAt: "2026-12-11T06:45:00.000Z",
				};
				return new Response(JSON.stringify(resp), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return undefined;
		});

		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		// Prompt Card hiển thị đầy đủ cùng lúc với Save Status Badge
		const promptCard = screen.getByTestId("placement-writing-prompt-card");
		expect(
			within(promptCard).getByTestId("placement-writing-prompt-title")
				.textContent,
		).toBe("Email");
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa có thay đổi",
		);

		vi.useFakeTimers();

		// Thu gọn & mở rộng Prompt Card không được kích hoạt auto-save
		const toggleBtn = within(promptCard).getByTestId(
			"placement-writing-prompt-toggle",
		);
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_600);
		});
		expect(draftCalls).toHaveLength(0);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa có thay đổi",
		);

		// Chỉnh điểm tổng Writing (IeltsSkillGradingSection.onOverallChange) -> kích hoạt auto-save
		setBandInput("writing-overall-input", "7");
		// Xoá lỗi Writing (PlacementErrorHighlighter.onChange) -> kích hoạt auto-save với writingErrors rỗng
		fireEvent.click(screen.getAllByLabelText("Xoá lỗi 1")[0] as HTMLElement);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa lưu...",
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});

		expect(draftCalls).toHaveLength(1);
		expect(draftCalls[0]?.body).toMatchObject({
			expectedDraftVersion: 0,
			draft: expect.objectContaining({
				writingScore: 7,
				writingErrors: [],
			}),
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toMatch(
			/Đã lưu lúc \d{2}:\d{2}/,
		);

		// Mở rộng lại Prompt Card vẫn giữ nguyên nội dung đề bài & điểm vừa nhập
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(
			within(promptCard).getByTestId("placement-writing-prompt-text")
				.textContent,
		).toBe("Write");
		expect(
			(screen.getByTestId("writing-overall-input") as HTMLInputElement).value,
		).toBe("7.0");
	});
});

describe("PlacementSubmissionPanel — AI Comment Suggester (#1180)", () => {
	it("gọi POST suggest-comment với snapshot điểm đang chấm, xác nhận inline khi ghi đè và kích hoạt touchAndAutoSave", async () => {
		const suggestCalls: Array<{ url: string; body: Record<string, unknown> }> =
			[];
		const draftCalls: Array<{ body: Record<string, unknown> }> = [];
		const sub = makeSub({
			teacherFeedback: "Ghi chú ban đầu của Cô Mỹ.",
			draftVersion: 0,
		});

		stubFetch((url, method, body) => {
			if (isGet(url, method)) return sub;
			if (
				url.includes("/placement-submission/suggest-comment") &&
				method === "POST"
			) {
				const parsedBody = (body ?? {}) as Record<string, unknown>;
				suggestCalls.push({ url, body: parsedBody });
				return new Response(
					JSON.stringify({
						comment: "Học viên có nền tảng tốt, phù hợp lộ trình IELTS.",
						tone: parsedBody.tone ?? "concise",
						language: parsedBody.language ?? "vi",
						model: "fake-v1",
						truncated: false,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/placement-submission/draft") && method === "PATCH") {
				const parsedBody = (body ?? {}) as Record<string, unknown>;
				draftCalls.push({ body: parsedBody });
				const resp: PlacementSubmissionDraftResponse = {
					submissionId: sub.id,
					draftJson: (
						parsedBody as {
							draft: PlacementSubmissionDraftResponse["draftJson"];
						}
					).draft,
					draftVersion: draftCalls.length,
					draftUpdatedAt: "2026-12-11T09:40:00.000Z",
				};
				return new Response(JSON.stringify(resp), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return undefined;
		});

		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		// Bảo toàn Collapsible Writing Prompt Card của Wave 1
		expect(screen.getByTestId("placement-writing-prompt-card")).toBeTruthy();

		// Nhập điểm Writing rồi gọi gợi ý AI
		setBandInput("writing-overall-input", "6.5");
		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await screen.findByTestId("ai-comment-preview-card");

		expect(suggestCalls).toHaveLength(1);
		expect(suggestCalls[0]?.url).toContain(
			"/api/leads/lead-1/placement-submission/suggest-comment",
		);
		expect(suggestCalls[0]?.body).toMatchObject({
			tone: "concise",
			language: "vi",
			writingScore: 6.5,
			existingFeedback: "Ghi chú ban đầu của Cô Mỹ.",
		});

		// Bấm Áp dụng khi đã có text -> hiện xác nhận inline, CHƯA ghi đè textarea
		fireEvent.click(screen.getByTestId("ai-comment-apply-btn"));
		expect(screen.getByTestId("ai-comment-overwrite-confirm")).toBeTruthy();
		const textarea = screen.getByLabelText(
			"Nhận xét bài kiểm tra đầu vào",
		) as HTMLTextAreaElement;
		expect(textarea.value).toBe("Ghi chú ban đầu của Cô Mỹ.");

		// Bấm Xác nhận thay thế -> cập nhật textarea và kích hoạt auto-save draft
		vi.useFakeTimers();
		fireEvent.click(screen.getByTestId("ai-comment-confirm-replace-btn"));
		expect(textarea.value).toBe(
			"Học viên có nền tảng tốt, phù hợp lộ trình IELTS.",
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(draftCalls.length).toBeGreaterThanOrEqual(1);
		expect(draftCalls[draftCalls.length - 1]?.body).toMatchObject({
			draft: expect.objectContaining({
				teacherFeedback: "Học viên có nền tảng tốt, phù hợp lộ trình IELTS.",
			}),
		});
	});

	it("ẩn nút gợi ý AI khi bài Placement đã chốt (graded) hoặc user không có quyền publish (TA)", async () => {
		const gradedSub = makeSub({
			status: "graded",
			gradedAt: "2026-12-11T08:00:00.000Z",
		});
		stubFetch((url, method) => (isGet(url, method) ? gradedSub : undefined));

		renderPanel();
		await screen.findByTestId("placement-submission-panel");
		expect(screen.queryByTestId("ai-comment-suggest-btn")).toBeNull();
		cleanup();

		// Pending submission nhưng viewer là TA -> cũng ẩn nút
		const pendingSub = makeSub({ status: "pending_grading", gradedAt: null });
		stubFetch((url, method) => (isGet(url, method) ? pendingSub : undefined));
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		qc.setQueryData(["kernel"], { viewer: { role: "ta" } });
		render(
			<QueryClientProvider client={qc}>
				<PlacementSubmissionPanel studentId="stu-1" />
			</QueryClientProvider>,
		);
		await screen.findByTestId("placement-submission-panel");
		expect(screen.queryByTestId("ai-comment-suggest-btn")).toBeNull();
	});
});

describe("PlacementSubmissionPanel — Zalo copy timer cleanup (#1364)", () => {
	it("cancels the pending 2000ms copiedZalo timer on unmount", async () => {
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
			},
		});
		const { unmount } = render(
			<QueryClientProvider client={client}>
				<PlacementSubmissionPanel leadId="lead-1" />
			</QueryClientProvider>,
		);
		await screen.findByTestId("placement-submission-panel");

		vi.useFakeTimers();
		const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
		const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		await act(async () => {
			await Promise.resolve();
		});
		expect(screen.getByTestId("copy-zalo-result-btn").textContent).toContain(
			"Đã sao chép Zalo",
		);

		const copyCallIndex = setTimeoutSpy.mock.calls.findIndex(
			(args) => args[1] === 2000,
		);
		expect(copyCallIndex).toBeGreaterThanOrEqual(0);
		const copyTimerId = setTimeoutSpy.mock.results[copyCallIndex]?.value;

		unmount();
		expect(clearTimeoutSpy).toHaveBeenCalledWith(copyTimerId);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("does not schedule a timer or emit a toast when unmounted while clipboard resolve is pending", async () => {
		const resolveCase = Promise.withResolvers<void>();
		clipboardWriteMock.mockReturnValueOnce(resolveCase.promise);
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		const { unmount } = renderPanel();
		await screen.findByTestId("placement-submission-panel");

		vi.useFakeTimers();
		const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		unmount();
		await act(async () => {
			resolveCase.resolve();
			await Promise.resolve();
		});
		expect(
			setTimeoutSpy.mock.calls.filter((args) => args[1] === 2000),
		).toHaveLength(0);
		expect(toastMock.success).not.toHaveBeenCalled();
		expect(toastMock.error).not.toHaveBeenCalled();
	});

	it("does not schedule a timer or emit a toast when unmounted while clipboard reject is pending", async () => {
		const rejectCase = Promise.withResolvers<void>();
		clipboardWriteMock.mockReturnValueOnce(rejectCase.promise);
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		const { unmount } = renderPanel();
		await screen.findByTestId("placement-submission-panel");

		vi.useFakeTimers();
		const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

		fireEvent.click(screen.getByTestId("copy-zalo-result-btn"));
		unmount();
		await act(async () => {
			rejectCase.reject(new Error("denied"));
			await Promise.resolve();
		});
		expect(
			setTimeoutSpy.mock.calls.filter((args) => args[1] === 2000),
		).toHaveLength(0);
		expect(toastMock.success).not.toHaveBeenCalled();
		expect(toastMock.error).not.toHaveBeenCalled();
	});

	it("resets the 2000ms countdown when copy is clicked a second time", async () => {
		stubFetch((url, method) => (isGet(url, method) ? makeSub() : undefined));
		renderPanel();
		await screen.findByTestId("placement-submission-panel");

		vi.useFakeTimers();
		const btn = screen.getByTestId("copy-zalo-result-btn");

		fireEvent.click(btn);
		await act(async () => {
			await Promise.resolve();
		});
		expect(btn.textContent).toContain("Đã sao chép Zalo");

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1500);
		});
		expect(btn.textContent).toContain("Đã sao chép Zalo");

		fireEvent.click(btn);
		await act(async () => {
			await Promise.resolve();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		// 2500ms after the 1st click, only 1000ms after the 2nd click -> still copied.
		expect(btn.textContent).toContain("Đã sao chép Zalo");

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(btn.textContent).toContain("Sao chép tin nhắn Zalo");
	});
});
