// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AiGradingDraftView,
	GradingQueueItemV2,
	TeacherAutoSubmission,
	TeacherSubmission,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import * as gradingRepo from "@/lib/repos/grading";
import { gradingQueryKey, gradingQueueQueryKey } from "@/lib/repos/grading";
import { kernelQueryKey } from "@/lib/repos/kernel";

const mockNavigate = vi.fn();
const mockSearch = vi.hoisted(() => ({
	current: {} as {
		q?: string;
		mode?: "assignment" | "practice";
		skill?:
			| "writing"
			| "speaking"
			| "reading"
			| "listening"
			| "grammar"
			| "vocabulary";
		status?: "awaiting" | "graded" | "auto";
		from?:
			| "grading"
			| "class"
			| "student"
			| "study-pack"
			| "student-stats"
			| "class-stats"
			| "analytics";
		classId?: string;
	},
}));
const mockParams = vi.hoisted(() => ({
	attemptId: "att-prac-1",
}));
const mockFeatures = vi.hoisted(() => ({
	aiEnabled: false,
}));

vi.mock("@/lib/features", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/features")>();
	return {
		...actual,
		get AI_ENABLED() {
			return mockFeatures.aiEnabled;
		},
	};
});

// Route này dựng ngoài DataProvider; các test ở đây kiểm giao diện đầy đủ.
vi.mock("@/lib/use-teacher-ui-mode", () => ({
	useTeacherUiMode: () => "classic",
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) => ({
		...options,
		options,
		useParams: () => mockParams,
		useSearch: () => mockSearch.current,
	}),
	useNavigate: () => mockNavigate,
	useSearch: () => mockSearch.current,
	useBlocker: vi.fn(),
	Link: ({
		to,
		params,
		search,
		children,
		...rest
	}: {
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string>;
		children?: React.ReactNode;
	} & Record<string, unknown>) => {
		let href = to;
		if (params) {
			for (const [k, v] of Object.entries(params)) {
				href = href.replace(`$${k}`, v);
			}
		}
		if (search && Object.keys(search).length > 0) {
			const qs = new URLSearchParams(search).toString();
			if (qs) href = `${href}?${qs}`;
		}
		return (
			<a href={href} {...rest}>
				{children}
			</a>
		);
	},
}));

import {
	Route as GradingRouteDef,
	validateGradingAttemptSearch,
} from "./$attemptId";
import { Route as GradingQueueRouteDef, validateGradingSearch } from "./index";

const GradingRoute =
	(
		GradingRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(GradingRouteDef as unknown as { component: React.ComponentType }).component;

const GradingQueueRoute =
	(
		GradingQueueRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(GradingQueueRouteDef as unknown as { component: React.ComponentType })
		.component;

const QUEUE_ITEMS: GradingQueueItemV2[] = [
	{
		attemptId: "att-prac-w",
		mode: "practice",
		classId: "",
		className: "Luyện tập",
		title: "Writing Mock 1 — Technology",
		due: "",
		student: { id: "s-1", name: "Bảo Ngọc" },
		skill: "writing",
		part: "task2",
		submittedAt: "2026-10-20T10:00:00.000Z",
		grade: null,
	},
	{
		attemptId: "att-assign-s",
		mode: "assignment",
		classId: "class-1",
		className: "IELTS 6.5 Tối",
		title: "Speaking Part 2 — A memorable trip",
		due: "2026-10-25",
		student: { id: "s-2", name: "Lê Quang Huy" },
		skill: "speaking",
		part: "part2",
		submittedAt: "2026-10-19T14:00:00.000Z",
		grade: null,
	},
	{
		attemptId: "att-assign-w-graded",
		mode: "assignment",
		classId: "class-1",
		className: "IELTS 6.5 Tối",
		title: "Writing Task 1 — Line Graph",
		due: "2026-10-18",
		student: { id: "s-1", name: "Bảo Ngọc" },
		skill: "writing",
		part: "task1",
		submittedAt: "2026-10-18T09:00:00.000Z",
		grade: {
			scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
			band: 6.5,
			feedback: "Rõ bố cục.",
			gradedAt: "2026-10-18T12:00:00.000Z",
		},
	},
];

function renderQueue(items: GradingQueueItemV2[] = QUEUE_ITEMS) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	client.setQueryData(gradingQueueQueryKey, { items });
	return render(
		<QueryClientProvider client={client}>
			<GradingQueueRoute />
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	mockNavigate.mockReset();
	mockSearch.current = {};
	mockFeatures.aiEnabled = false;
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("GradingQueueRoute (/grading #383)", () => {
	it("validateSearch chuẩn hóa giá trị lạ về undefined và giữ nguyên giá trị hợp lệ", () => {
		expect(
			validateGradingSearch({
				q: "ngoc",
				mode: "practice",
				skill: "writing",
				status: "awaiting",
			}),
		).toEqual({
			q: "ngoc",
			mode: "practice",
			skill: "writing",
			status: "awaiting",
		});
		expect(
			validateGradingSearch({
				q: "",
				mode: "xyz",
				skill: "unknown",
				status: "invalid",
			}),
		).toEqual({
			q: undefined,
			mode: undefined,
			skill: undefined,
			status: undefined,
		});
		expect(
			validateGradingSearch({
				skill: "grammar",
				status: "auto",
			}),
		).toEqual({
			q: undefined,
			mode: undefined,
			skill: "grammar",
			status: "auto",
		});
	});

	it("hiển thị danh sách bài nộp, nhãn Luyện tập, trạng thái Chờ chấm / Đã chấm và aria-label theo học viên", () => {
		renderQueue();
		expect(screen.getByRole("heading", { name: "Chấm bài" })).toBeTruthy();
		expect(screen.getByText("Writing Mock 1 — Technology")).toBeTruthy();
		expect(screen.getByText("Speaking Part 2 — A memorable trip")).toBeTruthy();
		expect(screen.getByText("Writing Task 1 — Line Graph")).toBeTruthy();

		// Link hành động từng dòng có aria-label phân biệt với mục nav "Chấm bài"
		const gradeNgoc = screen.getByRole("link", {
			name: "Chấm bài của Bảo Ngọc",
		});
		expect(gradeNgoc.getAttribute("href")).toBe(
			"/grading/att-prac-w?from=grading",
		);
		const gradeHuy = screen.getByRole("link", {
			name: "Chấm bài của Lê Quang Huy",
		});
		expect(gradeHuy.getAttribute("href")).toBe(
			"/grading/att-assign-s?from=grading",
		);
		const editNgoc = screen.getByRole("link", {
			name: "Xem / sửa điểm của Bảo Ngọc",
		});
		expect(editNgoc.getAttribute("href")).toBe(
			"/grading/att-assign-w-graded?from=grading",
		);
		expect(screen.getByText("Đã chấm · Band 6.5")).toBeTruthy();
	});

	it("hiển thị bài tự chấm với trạng thái Tự chấm · X/Y, link Xem bài làm, không tính vào bài chờ chấm (#978)", () => {
		renderQueue([
			...QUEUE_ITEMS,
			{
				attemptId: "att-grammar-1",
				mode: "assignment",
				classId: "class-1",
				className: "IELTS Foundation 5.5 (Test)",
				title: "[Integration test] Grammar quick check 26/11",
				due: "2026-11-30",
				student: { id: "s-3", name: "Grok Test Student" },
				skill: "grammar",
				part: "grammar",
				submittedAt: "2026-11-26T08:29:00.000Z",
				grade: null,
				aiStatus: null,
				aiGradingMode: null,
				autoScore: { correctCount: 3, totalCount: 3 },
			},
		]);

		// Chỉ 2 bài Writing/Speaking chưa chấm (att-prac-w, att-assign-s), KHÔNG tính att-grammar-1
		expect(document.body.textContent).toContain(
			"2 bài chờ chấm · 4 bài đã nộp",
		);
		expect(document.body.textContent).not.toContain("Grammar · Grammar");
		expect(screen.getByText("Tự chấm · 3/3")).toBeTruthy();
		const reviewLink = screen.getByRole("link", {
			name: "Xem bài làm của Grok Test Student",
		});
		expect(reviewLink.getAttribute("href")).toBe(
			"/grading/att-grammar-1?from=grading",
		);
		expect(reviewLink.textContent).toBe("Xem bài làm");
	});

	it("lọc theo nguồn bài (Luyện tập), kỹ năng, trạng thái và tính counts chéo nhóm chính xác", () => {
		mockSearch.current = { mode: "practice" };
		renderQueue();

		// Chỉ còn dòng practice của Bảo Ngọc
		expect(screen.getByText("Writing Mock 1 — Technology")).toBeTruthy();
		expect(screen.queryByText("Speaking Part 2 — A memorable trip")).toBeNull();
		expect(screen.queryByText("Writing Task 1 — Line Graph")).toBeNull();

		// Group Nguồn bài vẫn đếm tổng trên tập chưa lọc mode: Bài tập lớp = 2, Luyện tập = 1
		const sourceGroup = screen.getByRole("group", { name: "Nguồn bài" });
		expect(sourceGroup.textContent).toContain("Bài tập lớp2");
		expect(sourceGroup.textContent).toContain("Luyện tập1");

		// Group Kỹ năng đếm trên tập đã lọc mode=practice: Writing = 1, Speaking = 0
		const skillGroup = screen.getByRole("group", { name: "Kỹ năng" });
		expect(skillGroup.textContent).toContain("Writing1");
		expect(skillGroup.textContent).toContain("Speaking0");

		// Bấm "Xóa bộ lọc" đẩy search rỗng lên URL
		fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/grading",
			search: {},
			replace: true,
		});
	});

	it("ô tìm kiếm debounce 300ms mới đẩy ?q= lên URL và lọc bỏ dấu tiếng Việt", () => {
		vi.useFakeTimers();
		renderQueue();
		const input = screen.getByLabelText(
			"Tìm theo học viên, tiêu đề đề hoặc lớp",
		);
		fireEvent.change(input, { target: { value: "quang huy" } });

		// Lọc client tức thì theo state query
		expect(screen.getByText("Speaking Part 2 — A memorable trip")).toBeTruthy();
		expect(screen.queryByText("Writing Mock 1 — Technology")).toBeNull();

		// Chưa hết 300ms -> chưa navigate
		vi.advanceTimersByTime(299);
		expect(mockNavigate).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/grading",
			search: { q: "quang huy" },
			replace: true,
		});
	});

	it("hiển thị empty state khi tổ chức chưa có bài nộp và khi bộ lọc không khớp", () => {
		renderQueue([]);
		expect(screen.getByTestId("grading-empty-state")).toBeTruthy();
		expect(screen.getByText("Chưa có bài nộp cần chấm")).toBeTruthy();
		cleanup();

		mockSearch.current = { mode: "practice", skill: "speaking" };
		renderQueue(QUEUE_ITEMS);
		expect(
			screen.getByText("Không có bài nộp nào phù hợp với bộ lọc."),
		).toBeTruthy();
	});

	it("hiển thị badge 'Đã lưu nháp' cho bài có nháp thủ công và không trùng badge AI 'Đang rà soát'", () => {
		const [baseItem] = QUEUE_ITEMS;
		if (!baseItem) throw new Error("missing base item");
		renderQueue([
			{
				...baseItem,
				aiStatus: "teacher_reviewing",
				aiGradingMode: null,
			},
		]);
		expect(screen.getByTestId("grading-draft-badge").textContent).toBe(
			"Đã lưu nháp",
		);
		expect(screen.queryByText("Đang rà soát")).toBeNull();
	});

	it("khi AI_ENABLED=true, badge 'Đã lưu nháp' và 'Đang rà soát' loại trừ nhau theo aiGradingMode", () => {
		mockFeatures.aiEnabled = true;
		const [manualBase, aiBase] = QUEUE_ITEMS;
		if (!manualBase || !aiBase) throw new Error("missing queue fixtures");
		renderQueue([
			{
				...manualBase,
				aiStatus: "teacher_reviewing",
				aiGradingMode: null,
			},
			{
				...aiBase,
				aiStatus: "teacher_reviewing",
				aiGradingMode: "standard",
			},
		]);
		expect(screen.getAllByTestId("grading-draft-badge")).toHaveLength(1);
		expect(screen.getAllByText("Đang rà soát")).toHaveLength(1);
	});
});

describe("GradingRoute (/grading/$attemptId) — practice submission support (#383)", () => {
	const PRACTICE_SUBMISSION: TeacherSubmission = {
		attemptId: "att-prac-1",
		classAssignmentId: "",
		classId: "",
		className: "Luyện tập",
		title: "Writing Mock 1 — Technology",
		due: "",
		student: { id: "s-1", name: "Bảo Ngọc" },
		skill: "writing",
		part: "task2",
		prompt: {
			prompt: "<p>Some people think technology is isolating.</p>",
			imageUrl: "",
			cueTopic: "",
			cuePoints: "",
			note: "",
		},
		startedAt: "2026-10-20T09:00:00.000Z",
		submittedAt: "2026-10-20T10:00:00.000Z",
		essay: "Technology connects people across the globe.",
		media: null,
		grade: null,
		annotations: [],
		practice: true,
	};

	it("bài tự luyện hiển thị link 'Về hàng chờ chấm' trỏ tới /grading?mode=practice, ẩn 'Hạn' trên kicker và invalidate queue khi lưu điểm", async () => {
		mockParams.attemptId = "att-prac-1";
		vi.spyOn(gradingRepo, "saveGrade").mockResolvedValue({
			scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
			band: 6.5,
			feedback: "Tốt",
			gradedAt: "2026-10-20T11:00:00.000Z",
		});
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidateSpy = vi.spyOn(client, "invalidateQueries");
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			grade: {
				scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
				band: 6,
				feedback: "",
				gradedAt: "2026-10-20T10:30:00.000Z",
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		const backLink = screen.getByRole("link", { name: "Về hàng chờ chấm" });
		expect(backLink.getAttribute("href")).toBe("/grading?mode=practice");
		expect(screen.queryByRole("link", { name: "Về lớp" })).toBeNull();
		expect(document.body.textContent).toContain("Bảo Ngọc");
		expect(document.body.textContent).toContain("Luyện tập");
		expect(document.body.textContent).not.toContain("· Hạn");

		// Bài đã công bố hiện nút "Cập nhật điểm", bấm mở popup xác nhận trước khi gọi API
		fireEvent.click(screen.getByRole("button", { name: "Cập nhật điểm" }));
		expect(screen.getByRole("dialog")).toBeTruthy();
		fireEvent.click(screen.getByTestId("confirm-publish-grade"));
		await vi.waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: gradingQueueQueryKey,
			});
		});
	});

	it("chấm dang dở không có AI draft vẫn Lưu nháp được, ẩn AiDraftPanel và gửi version 0", async () => {
		mockParams.attemptId = "att-prac-1";
		const saveDraftSpy = vi.spyOn(gradingRepo, "saveDraft").mockResolvedValue({
			status: "teacher_reviewing",
			aiScores: null,
			aiFeedback: "",
			reviewedScores: { task: 6.5 },
			reviewedFeedback: "Nhận xét nháp",
			gradingMode: "manual",
			version: 2,
			errorCode: null,
			publishedAt: null,
		});
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: null,
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		expect(screen.queryByTestId("ai-draft-panel")).toBeNull();
		fireEvent.change(screen.getByRole("slider", { name: "Task Response" }), {
			target: { value: "6.5" },
		});
		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Nhận xét nháp" },
		});
		fireEvent.click(screen.getByTestId("save-draft"));

		await vi.waitFor(() => {
			expect(saveDraftSpy).toHaveBeenCalledWith("att-prac-1", {
				scores: { task: 6.5 },
				feedback: "Nhận xét nháp",
				version: 0,
			});
		});
		await vi.waitFor(() => {
			expect(screen.getByTestId("draft-status-banner")).toBeTruthy();
			expect(screen.getByTestId("grade-saved").textContent).toContain(
				"Đã lưu nháp",
			);
		});
		expect(screen.queryByTestId("ai-draft-panel")).toBeNull();
	});

	it("bấm Gửi điểm mở popup xác nhận; Hủy không gọi saveGrade; Xác nhận mới gọi và khi 409 E-011 đóng confirm modal trước khi mở conflict modal", async () => {
		mockParams.attemptId = "att-prac-1";
		const saveGradeSpy = vi
			.spyOn(gradingRepo, "saveGrade")
			.mockRejectedValueOnce(
				new HttpError(409, "conflict", { reason: "E-selfomy-alignment-011" }),
			)
			.mockResolvedValueOnce({
				scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				band: 7,
				feedback: "Chốt",
				gradedAt: "2026-10-20T11:00:00.000Z",
			});

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				reviewedFeedback: "Chốt",
				gradingMode: "manual",
				version: 2,
				errorCode: null,
				publishedAt: null,
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Gửi điểm" }));
		expect(screen.getByTestId("confirm-publish-band").textContent).toBe("7.0");
		fireEvent.click(screen.getByTestId("cancel-publish-grade"));
		expect(saveGradeSpy).not.toHaveBeenCalled();
		expect(screen.queryByTestId("confirm-publish-grade")).toBeNull();

		// Bấm lại Gửi điểm -> Xác nhận -> 409 E-011 đóng confirm modal & mở conflict modal (không chồng dialog)
		fireEvent.click(screen.getByRole("button", { name: "Gửi điểm" }));
		fireEvent.click(screen.getByTestId("confirm-publish-grade"));
		await vi.waitFor(() => {
			expect(
				screen.getByTestId("conflict-dialog-message").textContent,
			).toContain("E-selfomy-alignment-011");
		});
		expect(screen.queryByTestId("confirm-publish-grade")).toBeNull();
	});

	it("giữ nguyên version tại thời điểm mở confirm modal ngay cả khi cache nền cập nhật version mới", async () => {
		mockParams.attemptId = "att-prac-1";
		const saveGradeSpy = vi.spyOn(gradingRepo, "saveGrade").mockResolvedValue({
			scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
			band: 7,
			feedback: "Chốt",
			gradedAt: "2026-12-07T08:00:00.000Z",
		});
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const initialSubmission: TeacherSubmission = {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				reviewedFeedback: "Chốt",
				gradingMode: "manual",
				version: 2,
				errorCode: null,
				publishedAt: null,
			},
		};
		client.setQueryData(gradingQueryKey("att-prac-1"), initialSubmission);
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Gửi điểm" }));
		// Giả lập refetch nền cập nhật aiDraft sang version 3 trong lúc modal xác nhận đang mở
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...initialSubmission,
			aiDraft: {
				...initialSubmission.aiDraft,
				version: 3,
				reviewedFeedback: "Người khác vừa lưu",
			},
		});
		fireEvent.click(screen.getByTestId("confirm-publish-grade"));

		await vi.waitFor(() => {
			expect(saveGradeSpy).toHaveBeenCalledWith("att-prac-1", {
				scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				feedback: "Chốt",
				version: 2,
				feedbackAudioAction: "keep",
			});
		});
	});

	it("khi AI_ENABLED=true vẫn ẩn AiDraftPanel cho nháp manual và xoá badge xanh khi lần Lưu nháp tiếp theo lỗi", async () => {
		mockFeatures.aiEnabled = true;
		mockParams.attemptId = "att-prac-1";
		const saveDraftSpy = vi
			.spyOn(gradingRepo, "saveDraft")
			.mockResolvedValueOnce({
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: { task: 6.5 },
				reviewedFeedback: "Nháp 1",
				gradingMode: "manual",
				version: 2,
				errorCode: null,
				publishedAt: null,
			})
			.mockRejectedValueOnce(new HttpError(500, "save draft failed"));
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: { task: 6 },
				reviewedFeedback: "Nháp ban đầu",
				gradingMode: "manual",
				version: 1,
				errorCode: null,
				publishedAt: null,
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		expect(screen.queryByTestId("ai-draft-panel")).toBeNull();
		fireEvent.click(screen.getByTestId("save-draft"));
		await vi.waitFor(() => {
			expect(screen.getByTestId("grade-saved").textContent).toContain(
				"Đã lưu nháp",
			);
		});

		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Nháp lỗi" },
		});
		fireEvent.click(screen.getByTestId("save-draft"));
		await vi.waitFor(() => {
			expect(saveDraftSpy).toHaveBeenCalledTimes(2);
			expect(screen.getByRole("alert")).toBeTruthy();
		});
		expect(screen.queryByTestId("grade-saved")).toBeNull();
	});

	it("TOS-33: TA thấy nút Chốt trả bài bị khóa nhưng bấm được Lưu bản nháp", async () => {
		mockParams.attemptId = "att-prac-1";
		const saveDraftSpy = vi.spyOn(gradingRepo, "saveDraft").mockResolvedValue({
			status: "teacher_reviewing",
			aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
			aiFeedback: "AI feedback",
			reviewedScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
			reviewedFeedback: "TA nhận xét",
			gradingMode: "standard",
			version: 2,
			errorCode: null,
			publishedAt: null,
		});
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(kernelQueryKey, { viewer: { role: "ta" } });
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "ai_drafted",
				aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
				aiFeedback: "AI feedback",
				reviewedScores: null,
				reviewedFeedback: "",
				gradingMode: "standard",
				version: 1,
				errorCode: null,
				publishedAt: null,
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		const draftBtn = screen.getByTestId("save-draft") as HTMLButtonElement;
		expect(publishBtn.disabled).toBe(true);
		expect(draftBtn.disabled).toBe(false);

		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "TA nhận xét" },
		});
		fireEvent.click(draftBtn);
		await vi.waitFor(() => {
			expect(saveDraftSpy).toHaveBeenCalledWith("att-prac-1", {
				scores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
				feedback: "TA nhận xét",
				version: 1,
			});
		});
	});

	it("TOS-33: lỗi 409 E-011 mở hộp thoại, bấm Tải lại bản mới nhất giữ nội dung ở vùng Bản bạn đang sửa", async () => {
		mockParams.attemptId = "att-prac-1";
		vi.spyOn(gradingRepo, "saveDraft").mockRejectedValue(
			new HttpError(409, "conflict", { reason: "E-selfomy-alignment-011" }),
		);
		const latestSubmission: TeacherSubmission = {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "teacher_reviewing",
				aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
				aiFeedback: "AI feedback",
				reviewedScores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
				reviewedFeedback: "Bản mới nhất từ nhân sự khác",
				gradingMode: "standard",
				version: 2,
				errorCode: null,
				publishedAt: null,
			},
		};
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify(latestSubmission), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
			},
		});
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "ai_drafted",
				aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
				aiFeedback: "AI feedback",
				reviewedScores: null,
				reviewedFeedback: "",
				gradingMode: "standard",
				version: 1,
				errorCode: null,
				publishedAt: null,
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Nhận xét đang gõ dở" },
		});
		fireEvent.click(screen.getByTestId("save-draft"));

		await vi.waitFor(() => {
			expect(
				screen.getByTestId("conflict-dialog-message").textContent,
			).toContain("E-selfomy-alignment-011");
		});

		fireEvent.click(screen.getByTestId("reload-latest-draft"));

		await vi.waitFor(() => {
			expect(
				(document.getElementById("grade-feedback") as HTMLTextAreaElement)
					.value,
			).toBe("Bản mới nhất từ nhân sự khác");
		});
		// Nội dung đang gõ vẫn được giữ lại ở vùng "Bản bạn đang sửa".
		expect(
			screen.getByTestId("conflict-preserved-draft").textContent,
		).toContain("Nhận xét đang gõ dở");
	});

	it("issue #615: trong lúc lưu nháp (in-flight pending), inputs bị khóa và sau khi resolve, form remount với dữ liệu server", async () => {
		mockParams.attemptId = "att-prac-1";
		const { promise, resolve: resolveSave } =
			Promise.withResolvers<AiGradingDraftView>();
		vi.spyOn(gradingRepo, "saveDraft").mockImplementation(() => promise);

		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
			},
		});
		client.setQueryData(gradingQueryKey("att-prac-1"), {
			...PRACTICE_SUBMISSION,
			aiDraft: {
				status: "ai_drafted",
				aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
				aiFeedback: "AI feedback",
				reviewedScores: null,
				reviewedFeedback: "",
				gradingMode: "standard",
				version: 1,
				errorCode: null,
				publishedAt: null,
			},
		});
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		const feedback = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		const draftBtn = screen.getByTestId("save-draft") as HTMLButtonElement;

		fireEvent.change(feedback, {
			target: { value: "Nhận xét ban đầu" },
		});
		fireEvent.click(draftBtn);

		// Trong lúc request đang pending, inputs bị khóa
		await vi.waitFor(() => {
			expect(feedback.disabled).toBe(true);
			expect(draftBtn.disabled).toBe(true);
			expect(screen.getByTestId("grade-form").getAttribute("aria-busy")).toBe(
				"true",
			);
		});

		// Resolve mutation với version mới
		const updatedDraft: AiGradingDraftView = {
			status: "teacher_reviewing",
			aiScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
			aiFeedback: "AI feedback",
			reviewedScores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
			reviewedFeedback: "Nhận xét ban đầu",
			gradingMode: "standard",
			version: 2,
			errorCode: null,
			publishedAt: null,
		};
		resolveSave(updatedDraft);

		// Form remount với version 2, hiện grade-saved và feedback đã lưu
		await vi.waitFor(() => {
			expect(screen.getByTestId("grade-saved")).toBeTruthy();
			const remountedFeedback = document.getElementById(
				"grade-feedback",
			) as HTMLTextAreaElement;
			expect(remountedFeedback.disabled).toBe(false);
			expect(remountedFeedback.value).toBe("Nhận xét ban đầu");
		});
	});
});

describe("GradingQueueRoute — demo grading sample (#508)", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("shows create demo sample button in empty state and delete button when demo-attempt is present", async () => {
		const createSpy = vi
			.spyOn(gradingRepo, "createDemoGradingSample")
			.mockResolvedValue({ attemptId: "demo-attempt:org-1" });
		const deleteSpy = vi
			.spyOn(gradingRepo, "deleteDemoGradingSample")
			.mockResolvedValue(undefined);

		renderQueue([]);
		const createBtn = screen.getByTestId("create-demo-grading-sample");
		expect(createBtn.textContent).toContain("Tạo bài nộp mẫu dùng thử");
		fireEvent.click(createBtn);
		await vi.waitFor(() => {
			expect(createSpy).toHaveBeenCalledTimes(1);
		});

		cleanup();
		renderQueue([
			{
				attemptId: "demo-attempt:org-1",
				mode: "practice",
				classId: "",
				className: "Luyện tập",
				title: "[Mẫu dùng thử] IELTS Writing Task 2 — AI in Education",
				due: "",
				student: {
					id: "demo-student:org-1",
					name: "Nguyễn Minh Anh (Học viên mẫu)",
				},
				skill: "writing",
				part: "task2",
				submittedAt: "2026-10-30T10:00:00.000Z",
				grade: null,
				aiStatus: "ai_drafted",
			},
		]);
		const deleteBtn = screen.getByTestId("delete-demo-grading-sample");
		expect(deleteBtn.textContent).toContain("Xóa bài nộp mẫu");
		fireEvent.click(deleteBtn);
		await vi.waitFor(() => {
			expect(deleteSpy).toHaveBeenCalledTimes(1);
		});
	});
});

describe("GradingRoute (/grading/$attemptId) — auto-graded review & back links (#978)", () => {
	const AUTO_SUBMISSION: TeacherAutoSubmission = {
		kind: "auto",
		attemptId: "att-mc-1",
		classAssignmentId: "ca-1",
		classId: "class-1",
		className: "IELTS Foundation 5.5 (Test)",
		title: "[Integration test] Grammar quick check 26/11",
		due: "2026-11-30",
		student: { id: "st-9", name: "Grok Test Student" },
		skill: "grammar",
		part: "",
		startedAt: "2026-11-26T08:25:00.000Z",
		submittedAt: "2026-11-26T08:29:00.000Z",
		correctCount: 3,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 3,
		items: [
			{ verdict: "correct", key: "A", answer: "A" },
			{ verdict: "correct", key: "B", answer: "B" },
			{ verdict: "correct", key: "C", answer: "C" },
		],
		detail: {
			skill: "grammar",
			type: "mcq",
			band: "5.5",
			intro: "",
			prompt: "<p>Choose the right option.</p>",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			note: "",
		},
		questions: [
			{
				stem: "Q1",
				opts: ["A", "B", "C", "D"],
				type: "mcq",
				pin: null,
				key: "A",
				alts: "",
				verdict: "correct",
				answer: "A",
			},
			{
				stem: "Q2",
				opts: ["A", "B", "C", "D"],
				type: "mcq",
				pin: null,
				key: "B",
				alts: "",
				verdict: "correct",
				answer: "B",
			},
			{
				stem: "Q3",
				opts: ["A", "B", "C", "D"],
				type: "mcq",
				pin: null,
				key: "C",
				alts: "",
				verdict: "correct",
				answer: "C",
			},
		],
	};

	it("renders read-only AutoSubmissionView without GradeForm and adapts back link by ?from=", () => {
		mockParams.attemptId = "att-mc-1";
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-mc-1"), AUTO_SUBMISSION);

		mockSearch.current = { from: "student" };
		const { rerender } = render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("auto-submission-view")).toBeTruthy();
		expect(screen.getByTestId("auto-submission-score").textContent).toBe("3/3");
		expect(screen.queryByTestId("grade-form")).toBeNull();
		expect(
			screen.getByRole("link", { name: "Về học viên" }).getAttribute("href"),
		).toBe("/students/st-9?tab=assign");

		mockSearch.current = { from: "grading" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen
				.getByRole("link", { name: "Về hàng chờ chấm" })
				.getAttribute("href"),
		).toBe("/grading");

		mockSearch.current = { from: "class" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen.getByRole("link", { name: "Về lớp" }).getAttribute("href"),
		).toBe("/classes/class-1?tab=assignments");

		mockSearch.current = { from: "study-pack" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen
				.getByRole("link", { name: "Về Self Study Plan" })
				.getAttribute("href"),
		).toBe("/classes/class-1?tab=study-pack&assignmentId=ca-1");

		mockSearch.current = { from: "student-stats" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen
				.getByRole("link", { name: "Về thống kê học viên" })
				.getAttribute("href"),
		).toBe("/students/st-9?tab=stats");

		mockSearch.current = { from: "analytics" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen.getByRole("link", { name: "Về thống kê" }).getAttribute("href"),
		).toBe("/analytics");

		// Practice attempt with classId === null still returns to class stats via search.classId
		expect(
			validateGradingAttemptSearch({
				from: "class-stats",
				classId: "  cl-from-url  ",
			}),
		).toEqual({
			from: "class-stats",
			classId: "cl-from-url",
		});
		expect(
			validateGradingAttemptSearch({
				from: "student-stats",
				classId: "   ",
			}),
		).toEqual({
			from: "student-stats",
		});
		expect(validateGradingAttemptSearch({ from: "analytics" })).toEqual({
			from: "analytics",
		});
		client.setQueryData(gradingQueryKey("att-mc-1"), {
			...AUTO_SUBMISSION,
			classId: null,
			className: null,
			practice: true,
		});
		mockSearch.current = { from: "class-stats", classId: "cl-from-url" };
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(
			screen
				.getByRole("link", { name: "Về thống kê lớp" })
				.getAttribute("href"),
		).toBe("/classes/cl-from-url?tab=stats");
	});

	it("shows auto-submission-band sibling for Reading IELTS while preserving auto-submission-score, and omits for Grammar/Communication", () => {
		mockParams.attemptId = "att-rl-head";
		mockSearch.current = { from: "class" };
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-rl-head"), {
			...AUTO_SUBMISSION,
			attemptId: "att-rl-head",
			skill: "reading",
			correctCount: 11,
			wrongCount: 2,
			totalCount: 13,
			detail: {
				...AUTO_SUBMISSION.detail,
				skill: "reading",
			},
		});

		const { rerender } = render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("auto-submission-score").textContent).toBe(
			"11/13",
		);
		expect(screen.getByTestId("auto-submission-band").textContent).toBe(
			"~Band 7.5 (34/40)",
		);

		mockParams.attemptId = "att-rl-exact";
		client.setQueryData(gradingQueryKey("att-rl-exact"), {
			...AUTO_SUBMISSION,
			attemptId: "att-rl-exact",
			skill: "listening",
			correctCount: 34,
			wrongCount: 6,
			totalCount: 40,
			detail: {
				...AUTO_SUBMISSION.detail,
				skill: "listening",
			},
		});
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("auto-submission-score").textContent).toBe(
			"34/40",
		);
		expect(screen.getByTestId("auto-submission-band").textContent).toBe(
			"Band 7.5",
		);

		mockParams.attemptId = "att-rl-comm";
		client.setQueryData(gradingQueryKey("att-rl-comm"), {
			...AUTO_SUBMISSION,
			attemptId: "att-rl-comm",
			classType: "communication",
			skill: "reading",
			correctCount: 11,
			wrongCount: 2,
			totalCount: 13,
			detail: {
				...AUTO_SUBMISSION.detail,
				skill: "reading",
			},
		});
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("auto-submission-band")).toBeNull();

		mockParams.attemptId = "att-mc-1";
		client.setQueryData(gradingQueryKey("att-mc-1"), AUTO_SUBMISSION);
		rerender(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("auto-submission-score").textContent).toBe("3/3");
		expect(screen.queryByTestId("auto-submission-band")).toBeNull();
	});
});

describe("Grading queue & detail — phân tách phương thức Giao tiếp thang 100 vs IELTS", () => {
	it("hiển thị bộ lọc Phương thức, tag Giao tiếp/IELTS và điểm Đã chấm · XX/100 trên /grading", () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueueQueryKey, {
			items: [
				{
					attemptId: "att-comm-1",
					mode: "assignment",
					classId: "cls-comm",
					className: "Giao tiếp FOU",
					classType: "communication",
					title: "Speaking Unit 1",
					due: "2026-12-20",
					student: { id: "st-1", name: "Ngọc Anh" },
					skill: "speaking",
					part: "part1",
					submittedAt: "2026-12-06T08:00:00.000Z",
					grade: {
						scores: {
							fluency: 80,
							lexical: 85,
							grammar: 80,
							pronunciation: 85,
						},
						band: 83,
						scale: "communication_100",
						feedback: "Tốt",
						gradedAt: "2026-12-06T09:00:00.000Z",
					},
					aiStatus: null,
					aiGradingMode: null,
				},
				{
					attemptId: "att-ielts-1",
					mode: "assignment",
					classId: "cls-ielts",
					className: "IELTS 6.5",
					title: "Writing Task 2",
					due: "2026-12-20",
					student: { id: "st-2", name: "Minh Quân" },
					skill: "writing",
					part: "task2",
					submittedAt: "2026-12-06T08:00:00.000Z",
					grade: {
						scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
						band: 6.5,
						feedback: "Ổn",
						gradedAt: "2026-12-06T09:00:00.000Z",
					},
					aiStatus: null,
					aiGradingMode: null,
				},
				{
					attemptId: "att-comm-legacy-queue",
					mode: "assignment",
					classId: "cls-comm",
					className: "Giao tiếp FOU",
					classType: "communication",
					title: "Speaking cũ",
					due: "2026-12-19",
					student: { id: "st-3", name: "Hải Đăng" },
					skill: "speaking",
					part: "part1",
					submittedAt: "2026-12-05T08:00:00.000Z",
					grade: {
						scores: {
							fluency: 6.5,
							lexical: 6.5,
							grammar: 6.5,
							pronunciation: 6.5,
						},
						band: 6.5,
						feedback: "Ổn",
						gradedAt: "2026-12-05T09:00:00.000Z",
					},
					aiStatus: null,
					aiGradingMode: null,
				},
			],
		});
		mockSearch.current = {};
		render(
			<QueryClientProvider client={client}>
				<GradingQueueRoute />
			</QueryClientProvider>,
		);

		expect(screen.getByRole("group", { name: "Phương thức" })).toBeTruthy();
		expect(screen.getByText("Đã chấm · 83/100")).toBeTruthy();
		expect(screen.getByText("Đã chấm · Band 6.5")).toBeTruthy();
		const legacyRow = screen.getByText("Hải Đăng").closest("tr") as HTMLElement;
		expect(legacyRow.textContent).toContain("Đã chấm");
		expect(legacyRow.textContent).not.toContain("Band 6.5");
	});

	it("GradingRoute hiển thị phương thức Giao tiếp thang 100 và không prefill điểm IELTS cũ lệch thang", () => {
		mockParams.attemptId = "att-comm-legacy";
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(gradingQueryKey("att-comm-legacy"), {
			attemptId: "att-comm-legacy",
			classAssignmentId: "ca-comm-1",
			classId: "cls-comm",
			className: "Giao tiếp FOU",
			classType: "communication",
			gradingScale: "communication_100",
			title: "Writing Giao tiếp",
			due: "2026-12-20",
			student: { id: "st-1", name: "Ngọc Anh" },
			skill: "writing",
			part: "task2",
			prompt: {
				prompt: "<p>Write a paragraph about your weekend.</p>",
				imageUrl: "",
				cueTopic: "",
				cuePoints: "",
				note: "",
			},
			startedAt: "2026-12-06T08:00:00.000Z",
			submittedAt: "2026-12-06T08:15:00.000Z",
			essay: "<p>On weekends I go to the park.</p>",
			media: null,
			grade: {
				scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
				band: 6.5,
				scale: "ielts",
				feedback: "Nhận xét cũ",
				gradedAt: "2026-12-06T09:00:00.000Z",
			},
			annotations: [],
			aiDraft: null,
		});
		mockSearch.current = { from: "grading" };
		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("grading-method-label").textContent).toBe(
			"Giao tiếp · Thang điểm 100",
		);
		expect(screen.getByTestId("grade-overall-band").textContent).toBe("—");
		expect(screen.getByTestId("legacy-scale-warning")).toBeTruthy();
		expect(
			(document.getElementById("grade-task") as HTMLInputElement).getAttribute(
				"data-unset",
			),
		).toBe("true");
	});

	it("DEFECT-1 (#1181): khi aiDraft === null, lần auto-save đầu tiên KHÔNG remount GradeForm và single-flight drain đầy đủ", async () => {
		vi.useFakeTimers();
		mockParams.attemptId = "att-first-draft";
		const firstSave = Promise.withResolvers<AiGradingDraftView>();
		const secondSave = Promise.withResolvers<AiGradingDraftView>();
		const saveDraftSpy = vi
			.spyOn(gradingRepo, "saveDraft")
			.mockImplementationOnce(() => firstSave.promise)
			.mockImplementationOnce(() => secondSave.promise);

		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
			},
		});
		client.setQueryData(gradingQueryKey("att-first-draft"), {
			attemptId: "att-first-draft",
			classAssignmentId: "",
			classId: "",
			className: "Luyện tập",
			practice: true,
			title: "Writing Mock — First Draft",
			due: "",
			student: { id: "s-1", name: "Bảo Ngọc" },
			skill: "writing",
			part: "task2",
			prompt: {
				prompt: "<p>Write an essay.</p>",
				imageUrl: "",
				cueTopic: "",
				cuePoints: "",
				note: "",
			},
			startedAt: "2026-10-20T09:00:00.000Z",
			submittedAt: "2026-10-20T10:00:00.000Z",
			essay: "<p>Student essay content.</p>",
			media: null,
			grade: null,
			annotations: [],
			aiDraft: null,
		} satisfies TeacherSubmission);

		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		const textareaBefore = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		textareaBefore.focus();
		fireEvent.change(textareaBefore, { target: { value: "A" } });

		// Debounce 1500ms fires -> first auto-save (version 0) is in-flight
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(saveDraftSpy).toHaveBeenCalledTimes(1);
		expect(saveDraftSpy).toHaveBeenNthCalledWith(1, "att-first-draft", {
			scores: {},
			feedback: "A",
			version: 0,
		});

		// Teacher continues typing "AB" while first auto-save is still in-flight
		fireEvent.change(textareaBefore, { target: { value: "AB" } });
		expect(textareaBefore.value).toBe("AB");

		// First save resolves creating teacher_reviewing draft (version 2)
		await act(async () => {
			firstSave.resolve({
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: {},
				reviewedFeedback: "A",
				gradingMode: "manual",
				version: 2,
				errorCode: null,
				publishedAt: null,
			});
			await Promise.resolve();
		});

		// GradeForm MUST NOT remount: same DOM node, focus & value "AB" preserved
		const textareaAfter = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		expect(textareaAfter).toBe(textareaBefore);
		expect(textareaAfter.value).toBe("AB");
		expect(screen.queryByTestId("grading-draft-recovery-banner")).toBeNull();

		// Single-flight queue immediately drains "AB" with updated version 2
		expect(saveDraftSpy).toHaveBeenCalledTimes(2);
		expect(saveDraftSpy).toHaveBeenNthCalledWith(2, "att-first-draft", {
			scores: {},
			feedback: "AB",
			version: 2,
		});

		await act(async () => {
			secondSave.resolve({
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: {},
				reviewedFeedback: "AB",
				gradingMode: "manual",
				version: 3,
				errorCode: null,
				publishedAt: null,
			});
			await Promise.resolve();
		});

		expect(screen.getByTestId("grading-autosave-badge").textContent).toMatch(
			/Đã lưu lúc \d{2}:\d{2}/,
		);
		expect(screen.queryByTestId("grading-draft-recovery-banner")).toBeNull();
	});

	it("Speaking transcript polling & PATCH speaking-analysis KHÔNG remount GradeForm và bấm 'Chèn vào nhận xét' nối vào #grade-feedback kèm autosave", async () => {
		vi.useFakeTimers();
		mockParams.attemptId = "att-spk-poll";
		const draftResolve = Promise.withResolvers<AiGradingDraftView>();
		const saveDraftSpy = vi
			.spyOn(gradingRepo, "saveDraft")
			.mockImplementation(() => draftResolve.promise);

		const transcriptText =
			"In my free time, I really enjoy go to the coffee shop with my friends yesterday.";
		const patchSpy = vi
			.spyOn(gradingRepo, "patchSpeakingAnalysis")
			.mockResolvedValue({
				status: "ready",
				transcript: transcriptText,
				wordCount: 16,
				grammarIssues: [],
				ideaSuggestions: [],
				errorCode: null,
				transcribeModel: "gpt-4o-transcribe",
				analysisModel: "gpt-6-luna",
				startedAt: "2026-12-14T10:00:00.000Z",
				completedAt: "2026-12-14T10:00:10.000Z",
				updatedAt: "2026-12-14T10:00:11.000Z",
			});

		const baseSpeakingSubmission: TeacherSubmission = {
			attemptId: "att-spk-poll",
			classAssignmentId: "ca-spk",
			classId: "class-1",
			className: "IELTS 6.5",
			title: "Speaking Part 2 — Hobby",
			due: "2026-12-30",
			student: { id: "s-1", name: "Bảo Ngọc" },
			skill: "speaking",
			part: "part2",
			prompt: {
				prompt: "<p>Talk about your hobby.</p>",
				imageUrl: "",
				cueTopic: "A hobby",
				cuePoints: "What\nWhy",
				note: "",
			},
			startedAt: "2026-12-14T09:00:00.000Z",
			submittedAt: "2026-12-14T10:00:00.000Z",
			essay: null,
			media: {
				name: "bai-noi.mp3",
				type: "audio/mpeg",
				size: 2048,
				uploadedAt: "2026-12-14T09:59:00.000Z",
			},
			grade: null,
			aiDraft: null,
			speakingAnalysis: {
				status: "processing",
				transcript: "",
				wordCount: 0,
				grammarIssues: [],
				ideaSuggestions: [],
				errorCode: null,
				startedAt: "2026-12-14T10:00:00.000Z",
				completedAt: null,
				updatedAt: "2026-12-14T10:00:00.000Z",
			},
		};

		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
			},
		});
		client.setQueryData(
			gradingQueryKey("att-spk-poll"),
			baseSpeakingSubmission,
		);

		render(
			<QueryClientProvider client={client}>
				<GradingRoute />
			</QueryClientProvider>,
		);

		expect(
			screen
				.getByTestId("speaking-transcript-loading")
				.getAttribute("data-phase"),
		).toBe("transcribing");

		const feedbackBefore = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		feedbackBefore.focus();
		fireEvent.change(feedbackBefore, { target: { value: "Ý tốt." } });

		// Giả lập poll trả về transcribed -> ready (tiến fake timers 0ms để React Query notifyManager flush)
		await act(async () => {
			client.setQueryData(gradingQueryKey("att-spk-poll"), {
				...baseSpeakingSubmission,
				speakingAnalysis: {
					...baseSpeakingSubmission.speakingAnalysis!,
					status: "transcribed",
					transcript: transcriptText,
					wordCount: 16,
				},
			});
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(document.getElementById("grade-feedback")).toBe(feedbackBefore);
		expect(feedbackBefore.value).toBe("Ý tốt.");

		await act(async () => {
			client.setQueryData(gradingQueryKey("att-spk-poll"), {
				...baseSpeakingSubmission,
				speakingAnalysis: {
					status: "ready",
					transcript: transcriptText,
					wordCount: 16,
					grammarIssues: [
						{
							id: "g-ai-1",
							category: "grammar",
							quote: "enjoy go",
							start: transcriptText.indexOf("enjoy go"),
							end: transcriptText.indexOf("enjoy go") + "enjoy go".length,
							correction: "enjoy going",
							explanation: "Dùng V-ing sau enjoy.",
							source: "ai",
						},
					],
					ideaSuggestions: [],
					errorCode: null,
					transcribeModel: "gpt-4o-transcribe",
					analysisModel: "gpt-6-luna",
					startedAt: "2026-12-14T10:00:00.000Z",
					completedAt: "2026-12-14T10:00:10.000Z",
					updatedAt: "2026-12-14T10:00:10.000Z",
				},
			});
			await vi.advanceTimersByTimeAsync(0);
		});

		expect(document.getElementById("grade-feedback")).toBe(feedbackBefore);
		expect(feedbackBefore.value).toBe("Ý tốt.");

		// Bấm Chèn vào nhận xét -> nối chuỗi vào #grade-feedback & triggerAutoSave
		fireEvent.click(screen.getByTestId("speaking-grammar-insert-btn"));
		expect(feedbackBefore.value).toBe(
			'Ý tốt.\n\n- Ngữ pháp: "enjoy go" → "enjoy going" (Dùng V-ing sau enjoy.)',
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(saveDraftSpy).toHaveBeenCalledWith("att-spk-poll", {
			scores: {},
			feedback:
				'Ý tốt.\n\n- Ngữ pháp: "enjoy go" → "enjoy going" (Dùng V-ing sau enjoy.)',
			version: 0,
		});

		await act(async () => {
			draftResolve.resolve({
				status: "teacher_reviewing",
				aiScores: null,
				aiFeedback: "",
				reviewedScores: {},
				reviewedFeedback: feedbackBefore.value,
				gradingMode: "manual",
				version: 2,
				errorCode: null,
				publishedAt: null,
			});
			await vi.advanceTimersByTimeAsync(0);
		});

		// Xoá thẻ lỗi gọi PATCH speaking-analysis cũng giữ nguyên GradeForm & giá trị
		fireEvent.click(screen.getByTestId("speaking-grammar-delete-btn"));
		fireEvent.click(screen.getByTestId("speaking-grammar-delete-confirm-btn"));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(patchSpy).toHaveBeenCalledWith("att-spk-poll", {
			grammarIssues: [],
		});
		expect(document.getElementById("grade-feedback")).toBe(feedbackBefore);
		expect(feedbackBefore.value).toContain("enjoy going");
	});
});
