// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ClassStudyPacksResponse } from "@teacher-os/api/contracts";
import {
	formatViDateDisplay,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignPackToClassModal } from "./assign-pack-to-class-modal";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

const mockFetchClassStudyPacks =
	vi.fn<(classId: string) => Promise<ClassStudyPacksResponse>>();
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

vi.mock("@/lib/repos/study-pack", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/study-pack")>();
	return {
		...actual,
		fetchClassStudyPacks: (classId: string) =>
			mockFetchClassStudyPacks(classId),
		classStudyPacksQueryOptions: (classId: string) => ({
			queryKey: actual.classStudyPacksQueryKey(classId),
			queryFn: () => mockFetchClassStudyPacks(classId),
			staleTime: actual.STUDY_PACK_STALE_TIME_MS,
		}),
		assignStudyPackToClass: (
			classId: string,
			input: {
				packId: string;
				startDate: string;
				releaseTime: string;
				dueTime: string;
			},
		) => mockAssignStudyPackToClass(classId, input),
	};
});

const mockDataState: {
	classes: Array<{
		id: string;
		name: string;
		level: string;
		type: string;
		skills: string[];
		mode: string;
		syllabusId: null;
		schedule: string;
		sessionsTotal: number;
		sessionsDone: number;
		status: string;
		startDate?: string;
	}>;
	holidays: never[];
} = {
	classes: [
		{
			id: "cl-active",
			name: "IELTS Intensive A",
			level: "6.5+",
			type: "ielts",
			skills: ["Reading"],
			mode: "Online",
			syllabusId: null,
			schedule: "T2-T4",
			sessionsTotal: 20,
			sessionsDone: 4,
			status: "active",
		},
		{
			id: "cl-comm",
			name: "Giao tiếp Phản xạ",
			level: "6.5+",
			type: "communication",
			skills: [],
			mode: "Online",
			syllabusId: null,
			schedule: "T3-T5",
			sessionsTotal: 12,
			sessionsDone: 0,
			status: "active",
		},
		{
			id: "cl-paused",
			name: "IELTS Paused B",
			level: "5.5",
			type: "ielts",
			skills: ["Reading"],
			mode: "Offline",
			syllabusId: null,
			schedule: "T3-T5",
			sessionsTotal: 16,
			sessionsDone: 16,
			status: "paused",
		},
	],
	holidays: [],
};

vi.mock("@/lib/data-store", () => ({
	useData: () => ({ data: mockDataState }),
}));

function renderModal(ui: ReactNode) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>{ui}</QueryClientProvider>,
	);
}

const samplePack = {
	id: "pack-1",
	title: "Bộ đề 2 ngày Reading & Grammar",
	dayCount: 2,
	itemCount: 2,
	status: "ready" as const,
};

beforeEach(() => {
	mockFetchClassStudyPacks.mockReset();
	mockAssignStudyPackToClass.mockReset();
	mockFetchClassStudyPacks.mockResolvedValue({
		packs: [],
		holidays: [{ date: "2026-11-11", name: "Ngày nghỉ lễ" }],
	});
});

afterEach(() => {
	cleanup();
});

describe("AssignPackToClassModal", () => {
	it("filters only active classes and renders holiday-aware schedule preview with DatePickerInput/TimeInput24h", async () => {
		renderModal(
			<AssignPackToClassModal
				open={true}
				onClose={vi.fn()}
				pack={samplePack}
			/>,
		);

		const select = (await screen.findByLabelText(
			/Chọn lớp học/,
		)) as HTMLSelectElement;
		const optionTexts = Array.from(select.options).map((o) => o.textContent);
		expect(optionTexts).toContain("IELTS Intensive A · 6.5+");
		expect(optionTexts).toContain("Giao tiếp Phản xạ");
		expect(optionTexts.some((t) => t?.includes("Giao tiếp Phản xạ ·"))).toBe(
			false,
		);
		expect(optionTexts.some((t) => t?.includes("IELTS Paused B"))).toBe(false);

		const dateInput = document.getElementById(
			"assign-pack-start-date",
		) as HTMLInputElement;
		fireEvent.change(dateInput, { target: { value: "10/11/2026" } });

		expect(
			await screen.findByText(/Tự động bỏ qua ngày nghỉ: 11\/11\/2026/),
		).toBeTruthy();
		expect(
			screen.getByText(/Ngày 1 → 10\/11\/2026 \(06:00 – 17:00\)/),
		).toBeTruthy();
		expect(
			screen.getByText(/Ngày 2 → 12\/11\/2026 \(06:00 – 17:00\)/),
		).toBeTruthy();
	});

	it("submits assignment, shows toast/confirmation link to class page, and calls onAssigned", async () => {
		mockAssignStudyPackToClass.mockResolvedValue({
			packs: [],
			holidays: [],
		});
		const onAssigned = vi.fn();

		const { rerender } = renderModal(
			<AssignPackToClassModal
				open={true}
				onClose={vi.fn()}
				pack={samplePack}
				onAssigned={onAssigned}
			/>,
		);

		const dateInput = document.getElementById(
			"assign-pack-start-date",
		) as HTMLInputElement;
		fireEvent.change(dateInput, { target: { value: "10/11/2026" } });

		fireEvent.click(
			screen.getByRole("button", { name: "Xác nhận gán Self Study Plan" }),
		);

		await waitFor(() => {
			expect(mockAssignStudyPackToClass).toHaveBeenCalledWith("cl-active", {
				packId: "pack-1",
				startDate: "2026-11-10",
				releaseTime: "06:00",
				dueTime: "17:00",
			});
		});

		const classLink = (await screen.findByRole("link", {
			name: /Mở trang lớp học/,
		})) as HTMLAnchorElement;
		expect(classLink.getAttribute("href")).toBe("/classes/cl-active");
		expect(onAssigned).toHaveBeenCalledWith("cl-active");

		// Simulate parent data-store refresh changing mockDataState.classes reference
		mockDataState.classes = [...mockDataState.classes];
		rerender(
			<QueryClientProvider
				client={
					new QueryClient({ defaultOptions: { queries: { retry: false } } })
				}
			>
				<AssignPackToClassModal
					open={true}
					onClose={vi.fn()}
					pack={samplePack}
					onAssigned={onAssigned}
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByRole("link", { name: /Mở trang lớp học/ })).toBeTruthy();
	});

	it("handles 409 conflict errors gracefully without navigating", async () => {
		mockAssignStudyPackToClass.mockRejectedValue(
			Object.assign(new Error("conflict"), { status: 409 }),
		);

		renderModal(
			<AssignPackToClassModal
				open={true}
				onClose={vi.fn()}
				pack={samplePack}
			/>,
		);

		fireEvent.click(
			screen.getByRole("button", { name: "Xác nhận gán Self Study Plan" }),
		);

		expect(
			await screen.findByText(
				"Self Study Plan này đang chạy trên lớp với lịch khác.",
			),
		).toBeTruthy();
	});

	it("shows accurate active conflict warning, validates releaseTime >= dueTime, resets on reopen, and decouples onAssigned errors", async () => {
		mockFetchClassStudyPacks.mockResolvedValue({
			packs: [
				{
					id: "csp-1",
					classId: "cl-active",
					packId: "pack-1",
					title: samplePack.title,
					startDate: "2026-11-10",
					releaseTime: "06:00",
					dueTime: "17:00",
					status: "active",
					createdAt: "2026-11-01T00:00:00.000Z",
					cancelledAt: null,
					assignments: [],
				},
			],
			holidays: [],
		});
		const onAssignedRejects = vi
			.fn()
			.mockRejectedValue(new Error("refresh failed"));
		mockAssignStudyPackToClass.mockResolvedValue({
			packs: [],
			holidays: [],
		});

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={client}>
				<AssignPackToClassModal
					open={true}
					onClose={vi.fn()}
					pack={samplePack}
					onAssigned={onAssignedRejects}
				/>
			</QueryClientProvider>,
		);

		expect(
			await screen.findByText(/Để đổi lịch học mới, hãy dừng bản đang chạy/),
		).toBeTruthy();

		// Invalid releaseTime >= dueTime blocked client-side
		fireEvent.change(screen.getByLabelText(/Giờ mở bài/), {
			target: { value: "18:00" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Xác nhận gán Self Study Plan" }),
		);
		expect(
			await screen.findByText("Giờ hạn nộp phải sau giờ mở bài."),
		).toBeTruthy();
		expect(mockAssignStudyPackToClass).not.toHaveBeenCalled();

		// Fix releaseTime and submit while onAssigned rejects -> confirmation stays visible
		fireEvent.change(screen.getByLabelText(/Giờ mở bài/), {
			target: { value: "07:00" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Xác nhận gán Self Study Plan" }),
		);
		expect(
			await screen.findByRole("link", { name: /Mở trang lớp học/ }),
		).toBeTruthy();
		expect(screen.queryByText("Không thể gán Self Study Plan.")).toBeNull();

		// Close and reopen -> confirmation resets back to fresh form with default times
		rerender(
			<QueryClientProvider client={client}>
				<AssignPackToClassModal
					open={false}
					onClose={vi.fn()}
					pack={samplePack}
					onAssigned={onAssignedRejects}
				/>
			</QueryClientProvider>,
		);
		rerender(
			<QueryClientProvider client={client}>
				<AssignPackToClassModal
					open={true}
					onClose={vi.fn()}
					pack={samplePack}
					onAssigned={onAssignedRejects}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByRole("link", { name: /Mở trang lớp học/ })).toBeNull();
		expect(
			(screen.getByLabelText(/Giờ mở bài/) as HTMLInputElement).value,
		).toBe("06:00");
	});

	it("prefills openingDate + 1 (Sunday -> Monday), updates on class change, resets invalid draft, and preserves manual edits across store refresh", async () => {
		const originalClasses = mockDataState.classes;
		const [firstClass, secondClass] = originalClasses;
		if (!firstClass || !secondClass) {
			throw new Error("Expected fixture classes");
		}
		mockDataState.classes = [
			{
				...firstClass,
				startDate: "2026-11-07", // Saturday -> Monday 2026-11-09
			},
			{
				...secondClass,
				startDate: "2026-11-10", // Tuesday -> Wednesday 2026-11-11
			},
			{
				id: "cl-no-date",
				name: "IELTS Legacy No Date",
				level: "6.0",
				type: "ielts",
				skills: ["Reading"],
				mode: "Online",
				syllabusId: null,
				schedule: "T2",
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "",
			},
			{
				id: "cl-sun-open",
				name: "IELTS Sunday Opening",
				level: "6.0",
				type: "ielts",
				skills: ["Reading"],
				mode: "Online",
				syllabusId: null,
				schedule: "T2",
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "2026-11-08", // Sunday -> also resolves to Monday 2026-11-09
			},
		];

		try {
			mockAssignStudyPackToClass.mockResolvedValue({
				packs: [],
				holidays: [],
			});

			const client = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const { rerender } = render(
				<QueryClientProvider client={client}>
					<AssignPackToClassModal
						open={true}
						onClose={vi.fn()}
						pack={samplePack}
					/>
				</QueryClientProvider>,
			);

			const getDateInput = () =>
				document.getElementById("assign-pack-start-date") as HTMLInputElement;

			expect(getDateInput().value).toBe("09/11/2026");
			expect(
				screen.getByText(
					"Mặc định sau ngày khai giảng (07/11/2026) 1 ngày — rơi vào Chủ Nhật nên tự đẩy sang Thứ Hai (09/11/2026).",
				),
			).toBeTruthy();

			// Type invalid text so DatePickerInput marks draft invalid, then switch to another class
			// whose default resolves to the SAME ISO date (2026-11-09) — invalid draft must still reset!
			fireEvent.change(getDateInput(), { target: { value: "invalid-date" } });
			expect(getDateInput().getAttribute("aria-invalid")).toBe("true");

			fireEvent.change(screen.getByLabelText(/Chọn lớp học/), {
				target: { value: "cl-sun-open" },
			});
			expect(getDateInput().value).toBe("09/11/2026");
			expect(getDateInput().getAttribute("aria-invalid")).toBeNull();
			expect(
				screen.getByText(
					"Mặc định sau ngày khai giảng (08/11/2026) 1 ngày (09/11/2026).",
				),
			).toBeTruthy();

			// Switch to Tuesday-opening class -> updates to 11/11/2026 + skips holiday 11/11/2026
			fireEvent.change(screen.getByLabelText(/Chọn lớp học/), {
				target: { value: "cl-comm" },
			});
			expect(getDateInput().value).toBe("11/11/2026");
			expect(
				screen.getByText(
					"Mặc định sau ngày khai giảng (10/11/2026) 1 ngày (11/11/2026).",
				),
			).toBeTruthy();

			// Switch to class without startDate -> falls back to todayVN with no hint
			fireEvent.change(screen.getByLabelText(/Chọn lớp học/), {
				target: { value: "cl-no-date" },
			});
			expect(getDateInput().value).toBe(formatViDateDisplay(vietnamTodayISO()));
			expect(screen.queryByText(/Mặc định sau ngày khai giảng/)).toBeNull();

			// Manual edit must survive data.classes reference refresh
			fireEvent.change(getDateInput(), { target: { value: "15/11/2026" } });
			mockDataState.classes = [...mockDataState.classes];
			rerender(
				<QueryClientProvider client={client}>
					<AssignPackToClassModal
						open={true}
						onClose={vi.fn()}
						pack={samplePack}
					/>
				</QueryClientProvider>,
			);
			expect(getDateInput().value).toBe("15/11/2026");

			fireEvent.click(
				screen.getByRole("button", { name: "Xác nhận gán Self Study Plan" }),
			);
			await waitFor(() => {
				expect(mockAssignStudyPackToClass).toHaveBeenCalledWith("cl-no-date", {
					packId: "pack-1",
					startDate: "2026-11-15",
					releaseTime: "06:00",
					dueTime: "17:00",
				});
			});
		} finally {
			mockDataState.classes = originalClasses;
		}
	});

	it("updates startDate when active class startDate hydrates after modal opens before manual edit", async () => {
		const originalClasses = mockDataState.classes;
		const [firstClass] = originalClasses;
		if (!firstClass) {
			throw new Error("Expected fixture class");
		}
		mockDataState.classes = [
			{
				...firstClass,
				startDate: "",
			},
		];

		try {
			const client = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const { rerender } = render(
				<QueryClientProvider client={client}>
					<AssignPackToClassModal
						open={true}
						onClose={vi.fn()}
						pack={samplePack}
					/>
				</QueryClientProvider>,
			);

			const getDateInput = () =>
				document.getElementById("assign-pack-start-date") as HTMLInputElement;
			expect(getDateInput().value).toBe(formatViDateDisplay(vietnamTodayISO()));

			mockDataState.classes = [
				{
					...firstClass,
					startDate: "2026-11-07",
				},
			];
			rerender(
				<QueryClientProvider client={client}>
					<AssignPackToClassModal
						open={true}
						onClose={vi.fn()}
						pack={samplePack}
					/>
				</QueryClientProvider>,
			);

			await waitFor(() => {
				expect(getDateInput().value).toBe("09/11/2026");
			});
			expect(
				screen.getByText(
					"Mặc định sau ngày khai giảng (07/11/2026) 1 ngày — rơi vào Chủ Nhật nên tự đẩy sang Thứ Hai (09/11/2026).",
				),
			).toBeTruthy();
		} finally {
			mockDataState.classes = originalClasses;
		}
	});
});
