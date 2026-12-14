// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	ClassStudyPackAssignmentSubmissionsResponse,
	ClassStudyPacksResponse,
	StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildStudyPackSchedulePreview,
	ClassStudyPackSection,
} from "./class-study-pack-section";

const mockFetchClassStudyPacks =
	vi.fn<(classId: string) => Promise<ClassStudyPacksResponse>>();
const mockFetchStudyPacks =
	vi.fn<() => Promise<{ packs: StudyPackSummaryView[] }>>();
const mockAssignStudyPackToClass =
	vi.fn<
		(
			classId: string,
			input: {
				packId: string;
				startDate: string;
				releaseTime: string;
				dueTime: string;
			},
		) => Promise<ClassStudyPacksResponse>
	>();
const mockCancelClassStudyPack =
	vi.fn<
		(classId: string, classPackId: string) => Promise<ClassStudyPacksResponse>
	>();
const mockFetchClassStudyPackAssignmentSubmissions =
	vi.fn<
		(
			classId: string,
			assignmentId: string,
			signal?: AbortSignal,
		) => Promise<ClassStudyPackAssignmentSubmissionsResponse>
	>();

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

vi.mock("@/lib/repos/study-pack", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/study-pack")>();
	return {
		...actual,
		fetchClassStudyPacks: (...args: [string]) =>
			mockFetchClassStudyPacks(...args),
		fetchStudyPacks: () => mockFetchStudyPacks(),
		studyPacksQueryOptions: () => ({
			queryKey: actual.studyPacksQueryKey,
			queryFn: () => mockFetchStudyPacks(),
			staleTime: actual.STUDY_PACK_STALE_TIME_MS,
		}),
		classStudyPacksQueryOptions: (classId: string) => ({
			queryKey: actual.classStudyPacksQueryKey(classId),
			queryFn: () => mockFetchClassStudyPacks(classId),
			staleTime: actual.STUDY_PACK_STALE_TIME_MS,
		}),
		classStudyPackSubmissionsQueryOptions: (
			classId: string,
			assignmentId: string,
		) => ({
			queryKey: actual.classStudyPackSubmissionsQueryKey(classId, assignmentId),
			queryFn: ({ signal }: { signal?: AbortSignal }) =>
				mockFetchClassStudyPackAssignmentSubmissions(
					classId,
					assignmentId,
					signal,
				),
			staleTime: actual.STUDY_PACK_SUBMISSIONS_STALE_TIME_MS,
		}),
		assignStudyPackToClass: (
			...args: [
				string,
				{
					packId: string;
					startDate: string;
					releaseTime: string;
					dueTime: string;
				},
			]
		) => mockAssignStudyPackToClass(...args),
		cancelClassStudyPack: (...args: [string, string]) =>
			mockCancelClassStudyPack(...args),
		fetchClassStudyPackAssignmentSubmissions: (
			...args: [string, string, AbortSignal?]
		) => mockFetchClassStudyPackAssignmentSubmissions(...args),
	};
});

function createTestQueryClient() {
	return new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
}

function renderWithClient(
	ui: ReactNode,
	client: QueryClient = createTestQueryClient(),
) {
	return {
		client,
		...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
	};
}

const sampleReadyPack: StudyPackSummaryView = {
	id: "pack-1",
	orgId: "org-1",
	scope: "org",
	title: "Bộ đề Grammar & Reading 2 ngày",
	description: "Lộ trình ôn tập 2 ngày",
	level: "",
	status: "ready",
	sourcePackId: null,
	dayCount: 2,
	itemCount: 2,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

const sampleActiveClassPack: ClassStudyPacksResponse["packs"][number] = {
	id: "csp-1",
	classId: "cl-1",
	packId: "pack-1",
	title: "Bộ đề Grammar & Reading 2 ngày",
	startDate: "2026-11-01",
	releaseTime: "06:00",
	dueTime: "17:00",
	status: "active",
	createdAt: "2026-11-01T00:00:00.000Z",
	cancelledAt: null,
	assignments: [
		{
			assignmentId: "ca-1",
			promptId: "pr-1",
			title: "Grammar: Thì hiện tại hoàn thành",
			skill: "grammar",
			dayIndex: 1,
			date: "2026-11-01",
			availableAt: "2026-10-31T23:00:00.000Z",
			dueAt: "2026-11-01T10:00:00.000Z",
			isReleased: true,
			targetsTotal: 5,
			submittedCount: 3,
			submittedLateCount: 1,
			overdueCount: 0,
			pendingCount: 2,
		},
		{
			assignmentId: "ca-2",
			promptId: "pr-2",
			title: "Reading: Passage 1 TFNG",
			skill: "reading",
			dayIndex: 2,
			date: "2026-11-03",
			availableAt: "2026-11-02T23:00:00.000Z",
			dueAt: "2026-11-03T10:00:00.000Z",
			isReleased: false,
			targetsTotal: 5,
			submittedCount: 0,
			submittedLateCount: 0,
			overdueCount: 0,
			pendingCount: 5,
		},
	],
};

beforeEach(() => {
	mockFetchClassStudyPacks.mockReset();
	mockFetchStudyPacks.mockReset();
	mockAssignStudyPackToClass.mockReset();
	mockCancelClassStudyPack.mockReset();
	mockFetchClassStudyPackAssignmentSubmissions.mockReset();
});

afterEach(() => {
	cleanup();
});

describe("buildStudyPackSchedulePreview", () => {
	it("skips class holidays when projecting day dates", () => {
		const preview = buildStudyPackSchedulePreview("2026-11-01", 2, [
			{ date: "2026-11-02", name: "Nghỉ bù" },
		]);
		expect(preview.days).toEqual([
			{ dayIndex: 1, date: "2026-11-01" },
			{ dayIndex: 2, date: "2026-11-03" },
		]);
		expect(preview.skippedHolidays).toEqual([
			{ date: "2026-11-02", name: "Nghỉ bù" },
		]);
	});
});

describe("ClassStudyPackSection", () => {
	it("renders empty state when no study packs are assigned", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		expect(
			await screen.findByText("Chưa gán Self Study Plan nào cho lớp này"),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Gán Self Study Plan đầu tiên" }),
		).toBeTruthy();
	});

	it("opens assign modal, previews schedule skipping holidays, and assigns pack", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [{ date: "2026-11-02", name: "Nghỉ lễ trung tâm" }],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockAssignStudyPackToClass.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [{ date: "2026-11-02", name: "Nghỉ lễ trung tâm" }],
		});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		await screen.findByText("Chưa gán Self Study Plan nào cho lớp này");
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);

		const dialog = screen.getByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Ngày bắt đầu/), {
			target: { value: "2026-11-01" },
		});

		expect(
			within(dialog).getByText(
				/Tự động bỏ qua ngày nghỉ: 02\/11\/2026 \(Nghỉ lễ trung tâm\)/,
			),
		).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 1 → 01\/11\/2026/)).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 2 → 03\/11\/2026/)).toBeTruthy();

		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Xác nhận gán Self Study Plan",
			}),
		);

		await waitFor(() =>
			expect(mockAssignStudyPackToClass).toHaveBeenCalledWith("cl-1", {
				packId: "pack-1",
				startDate: "2026-11-01",
				releaseTime: "06:00",
				dueTime: "17:00",
			}),
		);

		expect(
			await screen.findByText("Grammar: Thì hiện tại hoàn thành"),
		).toBeTruthy();
	});

	it("renders released/unreleased statuses, submission progress, late counts, and cancels an active pack", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockCancelClassStudyPack.mockResolvedValue({
			packs: [
				{
					...sampleActiveClassPack,
					status: "cancelled",
					cancelledAt: "2026-11-01T12:00:00.000Z",
					assignments: [sampleActiveClassPack.assignments[0]],
				},
			],
			holidays: [],
		});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		const packLink = (await screen.findByRole("link", {
			name: "Bộ đề Grammar & Reading 2 ngày",
		})) as HTMLAnchorElement;
		expect(packLink.getAttribute("href")).toBe("/assignments/packs/pack-1");
		expect(screen.getByText("Đang chạy")).toBeTruthy();
		expect(
			screen.getByText("Bắt đầu: 01/11/2026 · Khung giờ: 06:00 – 17:00"),
		).toBeTruthy();
		expect(screen.getByText("Đã mở")).toBeTruthy();
		expect(screen.getByText("Chưa đến giờ")).toBeTruthy();
		expect(screen.getByText("3/5 đã nộp")).toBeTruthy();
		expect(screen.getByText("(1 nộp trễ)")).toBeTruthy();

		fireEvent.click(
			screen.getByRole("button", { name: "Huỷ Self Study Plan" }),
		);

		await waitFor(() =>
			expect(mockCancelClassStudyPack).toHaveBeenCalledWith("cl-1", "csp-1"),
		);

		expect(await screen.findByText("Đã huỷ")).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Huỷ Self Study Plan" }),
		).toBeNull();
	});

	it("displays cancelled error message and refreshes packs when assign fails with 409 'study pack was cancelled' (#554)", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockAssignStudyPackToClass.mockRejectedValueOnce(
			Object.assign(new Error("study pack was cancelled"), {
				status: 409,
				studyPackErrorCode: "study pack was cancelled",
			}),
		);

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		await screen.findByText("Chưa gán Self Study Plan nào cho lớp này");
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);

		const dialog = screen.getByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Ngày bắt đầu/), {
			target: { value: "2026-11-01" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Xác nhận gán Self Study Plan",
			}),
		);

		expect(
			await within(dialog).findByText(
				"Self Study Plan này vừa bị huỷ. Vui lòng kiểm tra lại danh sách.",
			),
		).toBeTruthy();
		expect(
			within(dialog).queryByText(
				"Self Study Plan này đang chạy trên lớp với lịch khác.",
			),
		).toBeNull();
		await waitFor(() =>
			expect(mockFetchClassStudyPacks).toHaveBeenCalledTimes(2),
		);
	});

	it("opens submissions modal from Xem kết quả, renders on-time/late/flip-first/unsubmitted students and links to /grading/$attemptId?from=study-pack", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockFetchClassStudyPackAssignmentSubmissions.mockResolvedValue({
			assignmentId: "ca-1",
			due: "2026-11-01",
			dueAt: "2026-11-01T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					studentName: "Nguyễn An",
					submittedAt: "2026-11-01T08:00:00.000Z",
					isLate: false,
					attemptId: "att-1",
					correctCount: 8,
					totalQuestions: 10,
				},
				{
					studentId: "st-2",
					studentName: "Trần Bình",
					submittedAt: "2026-11-01T11:30:00.000Z",
					isLate: true,
					attemptId: "att-2",
					correctCount: 5,
					totalQuestions: 10,
				},
				{
					studentId: "st-3",
					studentName: "Lê Chi",
					submittedAt: "2026-11-01T07:00:00.000Z",
					isLate: false,
					attemptId: "att-3",
					correctCount: null,
					totalQuestions: null,
				},
				{
					studentId: "st-4",
					studentName: "Phạm Dũng",
					submittedAt: null,
					isLate: false,
					attemptId: null,
					correctCount: null,
					totalQuestions: null,
				},
			],
		});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		// Single-DOM: counts appear exactly once each
		expect(await screen.findAllByText("3/5 đã nộp")).toHaveLength(1);
		expect(screen.getAllByText("(1 nộp trễ)")).toHaveLength(1);

		fireEvent.click(
			screen.getByRole("button", {
				name: "Xem kết quả Grammar: Thì hiện tại hoàn thành",
			}),
		);

		await waitFor(() =>
			expect(mockFetchClassStudyPackAssignmentSubmissions).toHaveBeenCalledWith(
				"cl-1",
				"ca-1",
				expect.any(AbortSignal),
			),
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Ngày 1 — 01/11/2026",
		});
		expect(within(dialog).getByText("Nguyễn An")).toBeTruthy();
		expect(within(dialog).getByText("Tự chấm · 8/10")).toBeTruthy();
		expect(within(dialog).getByText("Trần Bình")).toBeTruthy();
		expect(within(dialog).getByText("Đã nộp · trễ hạn")).toBeTruthy();
		expect(within(dialog).getByText("Tự chấm · 5/10")).toBeTruthy();
		expect(within(dialog).getByText("Lê Chi")).toBeTruthy();
		expect(within(dialog).getByText("Đã nộp")).toBeTruthy();
		expect(within(dialog).queryByText("Tự chấm · 0/0")).toBeNull();
		expect(within(dialog).getByText("Phạm Dũng")).toBeTruthy();

		const viewLink = within(dialog).getByRole("link", {
			name: "Xem bài làm của Nguyễn An",
		}) as HTMLAnchorElement;
		expect(viewLink.getAttribute("href")).toBe(
			"/grading/att-1?from=study-pack",
		);
	});

	it("opens submissions modal from Xem danh sách on 0-submission rows and retries on error", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockFetchClassStudyPackAssignmentSubmissions
			.mockRejectedValueOnce(new Error("network"))
			.mockResolvedValueOnce({
				assignmentId: "ca-2",
				due: "2026-11-03",
				dueAt: "2026-11-03T10:00:00.000Z",
				targets: [
					{
						studentId: "st-4",
						studentName: "Phạm Dũng",
						submittedAt: null,
						isLate: false,
						attemptId: null,
						correctCount: null,
						totalQuestions: null,
					},
				],
			});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		fireEvent.click(
			await screen.findByRole("button", {
				name: "Xem danh sách nộp bài Reading: Passage 1 TFNG",
			}),
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Ngày 2 — 03/11/2026",
		});
		expect(
			await within(dialog).findByText("Không tải được danh sách bài nộp."),
		).toBeTruthy();

		fireEvent.click(within(dialog).getByRole("button", { name: "Thử lại" }));
		expect(await within(dialog).findByText("Phạm Dũng")).toBeTruthy();
	});

	it("auto-opens modal once when initialAssignmentId matches and does not reopen after close", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockFetchClassStudyPackAssignmentSubmissions.mockResolvedValue({
			assignmentId: "ca-1",
			due: "2026-11-01",
			dueAt: "2026-11-01T10:00:00.000Z",
			targets: [],
		});

		renderWithClient(
			<ClassStudyPackSection classId="cl-1" initialAssignmentId="ca-1" />,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Ngày 1 — 01/11/2026",
		});
		expect(dialog).toBeTruthy();

		fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(mockFetchClassStudyPackAssignmentSubmissions).toHaveBeenCalledTimes(
			1,
		);
	});

	it("reuses React Query cache across tab unmount/remount and syncs classStudyPacks cache on cancel", async () => {
		const cancelledResponse: ClassStudyPacksResponse = {
			packs: [
				{
					...sampleActiveClassPack,
					status: "cancelled",
					cancelledAt: "2026-11-01T12:00:00.000Z",
				},
			],
			holidays: [],
		};
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockCancelClassStudyPack.mockResolvedValue(cancelledResponse);

		const client = createTestQueryClient();
		const first = renderWithClient(
			<ClassStudyPackSection classId="cl-1" />,
			client,
		);
		await screen.findByText("Grammar: Thì hiện tại hoàn thành");
		expect(mockFetchStudyPacks).toHaveBeenCalledTimes(1);
		expect(mockFetchClassStudyPacks).toHaveBeenCalledTimes(1);

		// Simulate switching tabs (unmount + remount within staleTime)
		first.unmount();
		renderWithClient(<ClassStudyPackSection classId="cl-1" />, client);
		await screen.findByText("Grammar: Thì hiện tại hoàn thành");
		expect(mockFetchStudyPacks).toHaveBeenCalledTimes(1);
		expect(mockFetchClassStudyPacks).toHaveBeenCalledTimes(1);

		// Cancelling updates shared ["class-study-packs", "cl-1"] cache immediately
		fireEvent.click(
			screen.getByRole("button", { name: "Huỷ Self Study Plan" }),
		);
		await screen.findByText("Đã huỷ");
		expect(client.getQueryData(["class-study-packs", "cl-1"])).toEqual(
			cancelledResponse,
		);
	});

	it("renders assignment header and rows inside one shared xl subgrid without column-gap overrides", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});

		renderWithClient(<ClassStudyPackSection classId="cl-1" />);

		const grid = await screen.findByTestId("study-pack-assignments-grid");
		expect(grid.className).toContain("xl:grid");
		expect(grid.className).toContain(
			"xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto]",
		);
		expect(grid.className).toContain("xl:gap-x-4");

		const header = within(grid).getByTestId("study-pack-assignments-header");
		expect(header.className).toContain("xl:col-span-6");
		expect(header.className).toContain("xl:grid-cols-subgrid");

		const list = within(grid).getByRole("list");
		expect(list.className).toContain("xl:col-span-6");
		expect(list.className).toContain("xl:grid-cols-subgrid");

		const rows = within(list).getAllByTestId("study-pack-assignment-row");
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.className).toContain("xl:col-span-6");
			expect(row.className).toContain("xl:grid-cols-subgrid");
			expect(row.className).toContain("gap-y-2");
			expect(row.className).toContain("xl:gap-y-0");
			expect(row.className).toContain("xl:px-0");
			expect(row.className.split(/\s+/)).not.toContain("gap-2");
			for (const col of [
				"date",
				"title",
				"skill",
				"status",
				"progress",
				"action",
			]) {
				expect(row.querySelector(`[data-col="${col}"]`)).not.toBeNull();
			}
			expect(row.querySelectorAll(".xl\\:contents")).toHaveLength(2);
		}

		// Single-DOM invariant & no hanging indent on late badge
		expect(screen.getAllByText("3/5 đã nộp")).toHaveLength(1);
		const lateText = screen.getByText("(1 nộp trễ)");
		expect(lateText.className.split(/\s+/)).not.toContain("ml-2");
	});

	it("prefills start date to openingDate + 1 (Friday -> Saturday), keeps Day 2 Sunday consecutive, and allows manual override", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockAssignStudyPackToClass.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});

		renderWithClient(
			<ClassStudyPackSection classId="cl-1" classStartDate="2026-11-06" />,
		);

		await screen.findByText("Chưa gán Self Study Plan nào cho lớp này");
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);

		const dialog = screen.getByRole("dialog");
		const startDateInput = within(dialog).getByLabelText(
			/Ngày bắt đầu/,
		) as HTMLInputElement;
		expect(startDateInput.value).toBe("2026-11-07");
		expect(
			within(dialog).getByText(
				"Mặc định sau ngày khai giảng (06/11/2026) 1 ngày (07/11/2026).",
			),
		).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 1 → 07\/11\/2026/)).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 2 → 08\/11\/2026/)).toBeTruthy();

		fireEvent.click(
			within(dialog).getByRole("button", {
				name: "Xác nhận gán Self Study Plan",
			}),
		);
		await waitFor(() =>
			expect(mockAssignStudyPackToClass).toHaveBeenCalledWith("cl-1", {
				packId: "pack-1",
				startDate: "2026-11-07",
				releaseTime: "06:00",
				dueTime: "17:00",
			}),
		);

		// Reopen and manually override start date
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);
		const reopenedDialog = screen.getByRole("dialog");
		const reopenedInput = within(reopenedDialog).getByLabelText(
			/Ngày bắt đầu/,
		) as HTMLInputElement;
		expect(reopenedInput.value).toBe("2026-11-07");
		fireEvent.change(reopenedInput, { target: { value: "2026-11-12" } });
		fireEvent.click(
			within(reopenedDialog).getByRole("button", {
				name: "Xác nhận gán Self Study Plan",
			}),
		);
		await waitFor(() =>
			expect(mockAssignStudyPackToClass).toHaveBeenLastCalledWith("cl-1", {
				packId: "pack-1",
				startDate: "2026-11-12",
				releaseTime: "06:00",
				dueTime: "17:00",
			}),
		);
	});

	it("shifts Sunday start date to next Monday (+2 days) when opening date is Saturday and shows Sunday-shift hint", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});
		mockAssignStudyPackToClass.mockResolvedValue({
			packs: [sampleActiveClassPack],
			holidays: [],
		});

		renderWithClient(
			<ClassStudyPackSection classId="cl-1" classStartDate="2026-11-07" />,
		);

		await screen.findByText("Chưa gán Self Study Plan nào cho lớp này");
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);

		const dialog = screen.getByRole("dialog");
		const startDateInput = within(dialog).getByLabelText(
			/Ngày bắt đầu/,
		) as HTMLInputElement;
		expect(startDateInput.value).toBe("2026-11-09");
		expect(
			within(dialog).getByText(
				"Mặc định sau ngày khai giảng (07/11/2026) 1 ngày — rơi vào Chủ Nhật nên tự đẩy sang Thứ Hai (09/11/2026).",
			),
		).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 1 → 09\/11\/2026/)).toBeTruthy();
		expect(within(dialog).getByText(/Ngày 2 → 10\/11\/2026/)).toBeTruthy();
	});

	it("falls back to vietnamTodayISO without opening hint when classStartDate is empty or legacy", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		mockFetchStudyPacks.mockResolvedValue({
			packs: [sampleReadyPack],
		});

		renderWithClient(
			<ClassStudyPackSection classId="cl-1" classStartDate="19/08" />,
		);

		await screen.findByText("Chưa gán Self Study Plan nào cho lớp này");
		fireEvent.click(
			screen.getByRole("button", { name: "Gán Self Study Plan" }),
		);

		const dialog = screen.getByRole("dialog");
		const startDateInput = within(dialog).getByLabelText(
			/Ngày bắt đầu/,
		) as HTMLInputElement;
		expect(startDateInput.value).toBe(vietnamTodayISO());
		expect(
			within(dialog).queryByText(/Mặc định sau ngày khai giảng/),
		).toBeNull();
	});
});
