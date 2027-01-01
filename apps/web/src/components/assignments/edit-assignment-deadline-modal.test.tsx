// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CLASS_ASSIGNMENT_ERROR_CODES } from "@teacher-os/api/contracts";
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
import { HttpError } from "@/lib/kernel-load-state";
import type { ClassAssignment } from "@/lib/mock-data";
import { notificationLogsAllQueryKey } from "@/lib/repos/notifications";

const mocks = vi.hoisted(() => ({
	classAssignments: [] as ClassAssignment[],
	dispatch: vi.fn(),
	refresh: vi.fn(),
	toastSuccess: vi.fn(),
}));

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: { classAssignments: mocks.classAssignments },
		dispatch: mocks.dispatch,
		refresh: mocks.refresh,
	}),
}));

vi.mock("sonner", () => ({
	toast: {
		success: mocks.toastSuccess,
		error: vi.fn(),
		info: vi.fn(),
	},
}));

import { EditAssignmentDeadlineModal } from "./edit-assignment-deadline-modal";

const FIXED_NOW_ISO = "2026-12-16T10:00:00+07:00";

const baseAssignment: ClassAssignment = {
	id: "ca-1",
	classId: "cl-1",
	promptId: "pr-1",
	title: "Writing Task 2 — Climate Change",
	due: "2026-12-18",
	dueAt: new Date(Date.parse("2026-12-18T21:00:00+07:00")).toISOString(),
	sessionDate: "2026-12-16",
	inProgressCount: 1,
	note: "",
	createdAt: "2026-12-10T08:00:00.000Z",
	targets: [
		{
			studentId: "st-1",
			submittedAt: new Date(
				Date.parse("2026-12-16T09:00:00+07:00"),
			).toISOString(),
		},
		{ studentId: "st-2", submittedAt: null },
		{ studentId: "st-3", submittedAt: null },
	],
};

function renderWithOptionalQuery(ui: ReactNode, queryClient?: QueryClient) {
	if (!queryClient) return render(ui);
	return render(
		<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
	);
}

beforeEach(() => {
	mocks.classAssignments = [];
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(Date.parse(FIXED_NOW_ISO)));
	mocks.dispatch.mockReset();
	mocks.refresh.mockReset();
	mocks.toastSuccess.mockReset();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("EditAssignmentDeadlineModal (ST-EAD-04)", () => {
	it("prefills current VN date/time, computes active unsubmitted count {U}, disables save on unchanged, and renders safely without QueryClientProvider", () => {
		renderWithOptionalQuery(
			<EditAssignmentDeadlineModal
				open
				assignment={baseAssignment}
				className="IELTS 7.0 Tối"
				activeStudentIds={["st-1", "st-2"]}
				onClose={vi.fn()}
			/>,
		);

		const dialog = screen.getByRole("dialog", { name: "Đổi hạn nộp bài tập" });
		const summary = within(dialog).getByTestId("edit-deadline-summary");
		expect(summary.textContent).toContain("Writing Task 2 — Climate Change");
		expect(summary.textContent).toContain("Lớp IELTS 7.0 Tối");
		expect(summary.textContent).toContain("Buổi Thứ Tư, 16/12");
		expect(summary.textContent).toContain("Hạn hiện tại: 21:00 18/12/2026");
		expect(summary.textContent).toContain("1/3 đã nộp");
		expect(
			within(summary).getByTestId("edit-deadline-in-progress-count")
				.textContent,
		).toBe("1 đang làm dở");
		expect(
			within(summary).queryByTestId("edit-deadline-overdue-badge"),
		).toBeNull();

		const dateInput = within(dialog).getByTestId(
			"edit-deadline-date-input",
		) as HTMLInputElement;
		const timeInput = within(dialog).getByTestId(
			"edit-deadline-time-input",
		) as HTMLInputElement;
		expect(dateInput.value).toBe("18/12/2026");
		expect(timeInput.value).toBe("21:00");

		// {U} matches activeStudentIds intersection (st-3 dropped -> U = 1, only st-2)
		const checkbox = within(dialog).getByTestId(
			"edit-deadline-notify-checkbox",
		) as HTMLInputElement;
		expect(checkbox.checked).toBe(true);
		expect(dialog.textContent).toContain(
			"Thông báo hạn nộp mới cho 1 học viên chưa nộp",
		);

		// Unchanged -> save disabled
		const saveBtn = within(dialog).getByTestId(
			"edit-deadline-submit-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(true);
		expect(
			within(dialog).getByTestId("edit-deadline-due-preview").textContent,
		).toContain("21:00");
	});

	it("shows contrast-safe Quá hạn badge on overdue assignments and normalizes legacy dueAt=null to 23:59", async () => {
		const overdueAssignment: ClassAssignment = {
			...baseAssignment,
			due: "2026-12-10",
			dueAt: new Date(Date.parse("2026-12-10T23:59:00+07:00")).toISOString(),
		};
		const { rerender } = render(
			<EditAssignmentDeadlineModal
				open
				assignment={overdueAssignment}
				className="IELTS 7.0"
				onClose={vi.fn()}
			/>,
		);

		const badge = screen.getByTestId("edit-deadline-overdue-badge");
		expect(badge.textContent).toContain("Quá hạn");
		expect(badge.className).toContain("bg-destructive-soft");
		expect(badge.className).toContain("text-foreground");
		expect(badge.className).not.toContain("text-white");
		expect(screen.getByTestId("edit-deadline-due-error").textContent).toBe(
			"Chọn hạn nộp từ hôm nay trở đi.",
		);
		expect(
			(screen.getByTestId("edit-deadline-submit-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// Switch to legacy dueAt: null for today -> defaults 23:59 and allows saving immediately
		const legacyAssignment: ClassAssignment = {
			...baseAssignment,
			id: "ca-legacy",
			due: "2026-12-16",
			dueAt: null,
			targets: [{ studentId: "st-1", submittedAt: null }],
		};
		rerender(
			<EditAssignmentDeadlineModal
				open
				assignment={legacyAssignment}
				onClose={vi.fn()}
			/>,
		);

		expect(
			(screen.getByTestId("edit-deadline-date-input") as HTMLInputElement)
				.value,
		).toBe("16/12/2026");
		expect(
			(screen.getByTestId("edit-deadline-time-input") as HTMLInputElement)
				.value,
		).toBe("23:59");
		const saveBtn = screen.getByTestId(
			"edit-deadline-submit-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(false);
	});

	it("validates VN dates/times, resets draftText on preset chips, and renders both U===0 variants", () => {
		const allSubmitted: ClassAssignment = {
			...baseAssignment,
			targets: [
				{
					studentId: "st-1",
					submittedAt: new Date(
						Date.parse("2026-12-16T08:00:00+07:00"),
					).toISOString(),
				},
			],
		};

		const { rerender } = render(
			<EditAssignmentDeadlineModal
				open
				assignment={allSubmitted}
				classSchedule={JSON.stringify({
					days: [2, 4], // T4 (Wed) and T6 (Fri) — 2026-12-16 is Wed
					start: "19:00",
					end: "20:30",
				})}
				activeStudentIds={["st-1"]}
				onClose={vi.fn()}
			/>,
		);

		expect(screen.queryByTestId("edit-deadline-notify-checkbox")).toBeNull();
		expect(screen.getByTestId("edit-deadline-notify-empty").textContent).toBe(
			"Tất cả học viên đã nộp bài — sẽ không gửi thông báo.",
		);

		// Variant 2: unsubmitted targets all dropped out of activeStudentIds
		const onlyInactiveLeft: ClassAssignment = {
			...baseAssignment,
			id: "ca-inactive-left",
			targets: [
				{
					studentId: "st-1",
					submittedAt: new Date(
						Date.parse("2026-12-16T08:00:00+07:00"),
					).toISOString(),
				},
				{ studentId: "st-dropped", submittedAt: null },
			],
		};
		rerender(
			<EditAssignmentDeadlineModal
				open
				assignment={onlyInactiveLeft}
				classSchedule={JSON.stringify({
					days: [2, 4],
					start: "19:00",
					end: "20:30",
				})}
				activeStudentIds={["st-1"]}
				onClose={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("edit-deadline-notify-checkbox")).toBeNull();
		expect(screen.getByTestId("edit-deadline-notify-empty").textContent).toBe(
			"Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo.",
		);

		// Invalid calendar date -> error message + save disabled
		const dateInput = screen.getByTestId("edit-deadline-date-input");
		fireEvent.change(dateInput, { target: { value: "31/02/2026" } });
		expect(screen.getByTestId("edit-deadline-due-error").textContent).toContain(
			"Ngày không hợp lệ",
		);
		expect(
			(screen.getByTestId("edit-deadline-submit-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// Clicking preset chip "Cuối buổi" clears stale invalid draftText and sets today 20:30
		fireEvent.click(screen.getByRole("button", { name: "Cuối buổi" }));
		expect(
			(screen.getByTestId("edit-deadline-date-input") as HTMLInputElement)
				.value,
		).toBe("16/12/2026");
		expect(
			(screen.getByTestId("edit-deadline-time-input") as HTMLInputElement)
				.value,
		).toBe("20:30");
		expect(
			screen.getByTestId("edit-deadline-due-preview").textContent,
		).toContain("16/12/2026 lúc 20:30");

		// Past time today (09:00 < 10:00) -> past time error
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "09:00" },
		});
		expect(screen.getByTestId("edit-deadline-due-error").textContent).toBe(
			"Giờ hạn nộp hôm nay phải sau thời điểm hiện tại.",
		);

		// Invalid time string
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "24:00" },
		});
		expect(screen.getByTestId("edit-deadline-due-error").textContent).toContain(
			"Giờ không hợp lệ",
		);
	});

	it("shows non-blocking shorten warning when submittedAt > newDueAtMs and still submits, invalidating grading & notificationLogs caches", async () => {
		// Simulate 23:59:10 VN window where st-1 submitted at 23:59:10 and teacher sets today 23:59 (23:59:00)
		vi.setSystemTime(new Date(Date.parse("2026-12-16T23:59:10+07:00")));
		const shortenAssignment: ClassAssignment = {
			...baseAssignment,
			due: "2026-12-20",
			dueAt: new Date(Date.parse("2026-12-20T23:59:00+07:00")).toISOString(),
			targets: [
				{
					studentId: "st-1",
					submittedAt: new Date(
						Date.parse("2026-12-16T23:59:10+07:00"),
					).toISOString(),
				},
				{ studentId: "st-2", submittedAt: null },
			],
		};

		const queryClient = new QueryClient();
		const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
		const onClose = vi.fn();
		const onUpdated = vi.fn();
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			id: "ca-1",
			due: "2026-12-16",
			dueAt: "2026-12-16T16:59:00.000Z",
			changed: true,
			notifiedStudentCount: 1,
		});

		renderWithOptionalQuery(
			<EditAssignmentDeadlineModal
				open
				assignment={shortenAssignment}
				activeStudentIds={["st-1", "st-2"]}
				onClose={onClose}
				onUpdated={onUpdated}
			/>,
			queryClient,
		);

		fireEvent.click(screen.getByRole("button", { name: "Hôm nay" }));

		const warnBox = screen.getByTestId("edit-deadline-shorten-warning");
		expect(warnBox.getAttribute("role")).toBe("note");
		expect(warnBox.className).toContain("bg-warn-soft");
		expect(warnBox.className).toContain("text-foreground");
		expect(warnBox.textContent).toContain(
			"Có 1 học viên đã nộp bài sau mốc hạn mới",
		);
		expect(warnBox.textContent).toContain("Đã nộp · trễ hạn");

		// Non-blocking: submit button remains enabled
		const saveBtn = screen.getByTestId(
			"edit-deadline-submit-btn",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(false);
		fireEvent.click(saveBtn);

		await waitFor(() => {
			expect(mocks.dispatch).toHaveBeenCalledWith({
				type: "update-class-assignment-deadline",
				classId: "cl-1",
				assignmentId: "ca-1",
				due: "2026-12-16",
				dueTime: "23:59",
				notifyStudents: true,
			});
		});

		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["kernel", "grading"],
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: notificationLogsAllQueryKey,
		});
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			"Đã cập nhật hạn nộp thành 23:59 16/12/2026 và gửi thông báo cho 1 học viên chưa nộp.",
		);
		expect(onUpdated).toHaveBeenCalledWith({
			assignmentId: "ca-1",
			due: "2026-12-16",
			dueAt: "2026-12-16T16:59:00.000Z",
			changed: true,
			notifiedStudentCount: 1,
		});
		expect(onClose).toHaveBeenCalled();
	});

	it("dispatches notifyStudents=false when unchecked and shows 0-notified toast without invalidating notificationLogs", async () => {
		const queryClient = new QueryClient();
		const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			id: "ca-1",
			due: "2026-12-22",
			dueAt: new Date(Date.parse("2026-12-22T20:00:00+07:00")).toISOString(),
			changed: true,
			notifiedStudentCount: 0,
		});

		renderWithOptionalQuery(
			<EditAssignmentDeadlineModal
				open
				assignment={baseAssignment}
				activeStudentIds={["st-1", "st-2", "st-3"]}
				onClose={vi.fn()}
			/>,
			queryClient,
		);

		fireEvent.click(screen.getByTestId("edit-deadline-notify-checkbox"));
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "22/12/2026" },
		});
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "20:00" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(mocks.dispatch).toHaveBeenCalledWith({
				type: "update-class-assignment-deadline",
				classId: "cl-1",
				assignmentId: "ca-1",
				due: "2026-12-22",
				dueTime: "20:00",
				notifyStudents: false,
			});
		});

		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["kernel", "grading"],
		});
		expect(invalidateSpy).not.toHaveBeenCalledWith({
			queryKey: notificationLogsAllQueryKey,
		});
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			"Đã cập nhật hạn nộp thành 20:00 22/12/2026.",
		);
	});

	it("keeps form open on 400 INVALID_DATE/PAST_TIME, blocks terminal 403/404 with Đóng button, and reconciles on outcome-unknown while locking Escape during save", async () => {
		const onClose = vi.fn();
		const { rerender } = render(
			<EditAssignmentDeadlineModal
				open
				assignment={baseAssignment}
				onClose={onClose}
			/>,
		);

		// 1. 400 PAST_TIME keeps modal open with entered input
		mocks.dispatch.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 400,
			code: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
			error: new HttpError(400, "invalid due time", {
				code: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
			}),
		});
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "25/12/2026" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("edit-deadline-api-error").textContent).toBe(
				"Giờ hạn nộp hôm nay phải sau thời điểm hiện tại.",
			);
		});
		expect(
			(screen.getByTestId("edit-deadline-date-input") as HTMLInputElement)
				.value,
		).toBe("25/12/2026");
		expect(screen.getByTestId("edit-deadline-submit-btn")).toBeTruthy();

		// 2. 404 ASSIGNMENT_NOT_FOUND switches to terminal Đóng + refresh()
		mocks.refresh.mockResolvedValue(true);
		mocks.dispatch.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 404,
			code: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
			error: new HttpError(404, "assignment not found", {
				code: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
			}),
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(
				screen.getByTestId("edit-deadline-api-error").textContent,
			).toContain("Bài tập đã được thu hồi trước đó");
		});
		expect(mocks.refresh).toHaveBeenCalledTimes(1);
		expect(screen.queryByTestId("edit-deadline-submit-btn")).toBeNull();
		expect(screen.getByTestId("edit-deadline-cancel-btn").textContent).toBe(
			"Đóng",
		);

		// 3. Switch assignment -> resets terminal state; test 403 without refresh
		rerender(
			<EditAssignmentDeadlineModal
				open
				assignment={{ ...baseAssignment, id: "ca-2" }}
				onClose={onClose}
			/>,
		);
		expect(screen.queryByTestId("edit-deadline-api-error")).toBeNull();
		expect(screen.getByTestId("edit-deadline-submit-btn")).toBeTruthy();

		mocks.dispatch.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 403,
			code: "FORBIDDEN",
			error: new HttpError(403, "forbidden", { code: "FORBIDDEN" }),
		});
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "26/12/2026" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("edit-deadline-api-error").textContent).toBe(
				"Bạn không có quyền điều chỉnh hạn nộp bài tập này.",
			);
		});
		expect(mocks.refresh).toHaveBeenCalledTimes(1);
		expect(screen.queryByTestId("edit-deadline-submit-btn")).toBeNull();

		// 4. Switch to ca-3 -> test saving Escape lock & outcome-unknown reconcile
		rerender(
			<EditAssignmentDeadlineModal
				open
				assignment={{ ...baseAssignment, id: "ca-3" }}
				onClose={onClose}
			/>,
		);
		let resolveDispatch!: (v: unknown) => void;
		mocks.dispatch.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveDispatch = resolve;
			}),
		);
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "27/12/2026" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));
		expect(screen.getByTestId("edit-deadline-submit-btn").textContent).toBe(
			"Đang lưu…",
		);

		// Escape locked during saving
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();

		resolveDispatch({ kind: "outcome-unknown", error: new Error("timeout") });
		const reconcileBtn = await screen.findByRole("button", {
			name: "Tải lại & kiểm tra",
		});
		fireEvent.click(reconcileBtn);

		await waitFor(() => {
			expect(mocks.refresh).toHaveBeenCalledTimes(2);
		});
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			"Đã đồng bộ danh sách bài đã giao.",
		);
		expect(onClose).toHaveBeenCalled();
	});

	it("keeps the deadline of an unopened test paper after its opening time and offers no notice", () => {
		render(
			<EditAssignmentDeadlineModal
				open
				assignment={{
					...baseAssignment,
					inProgressCount: 0,
					targets: [{ studentId: "st-2", submittedAt: null }],
					examLock: { opensAt: "2026-12-17T12:00:00.000Z" },
				}}
				onClose={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("edit-deadline-notify-checkbox")).toBeNull();
		expect(
			screen.getByTestId("edit-deadline-locked-note").textContent,
		).toContain("Tự mở lúc 19:00 17/12/2026");
		const save = screen.getByTestId(
			"edit-deadline-submit-btn",
		) as HTMLButtonElement;
		const date = screen.getByTestId("edit-deadline-date-input");
		fireEvent.change(date, { target: { value: "17/12/2026" } });
		fireEvent.blur(date);
		const time = screen.getByTestId("edit-deadline-time-input");
		fireEvent.change(time, { target: { value: "19:00" } });
		fireEvent.blur(time);
		expect(screen.getByTestId("edit-deadline-due-error").textContent).toContain(
			"19:00 17/12/2026",
		);
		expect(save.disabled).toBe(true);
		fireEvent.change(time, { target: { value: "20:30" } });
		fireEvent.blur(time);
		expect(save.disabled).toBe(false);
	});

	it("says the new deadline covers every part of a test, and counts a student as done only after all of them", () => {
		const part = (position: number, submittedAt: string | null) => ({
			...baseAssignment,
			id: `k-${position}`,
			inProgressCount: 0,
			testDelivery: { key: "k", title: "Đề tổng hợp", position },
			targets: [{ studentId: "st-1", submittedAt }],
		});
		const handedIn = new Date(
			Date.parse("2026-12-16T09:00:00+07:00"),
		).toISOString();
		mocks.classAssignments = [part(0, handedIn), part(1, null)];
		render(
			<EditAssignmentDeadlineModal
				open
				assignment={mocks.classAssignments[1] ?? null}
				onClose={vi.fn()}
			/>,
		);
		const dialog = screen.getByRole("dialog", { name: "Đổi hạn nộp bộ đề" });
		expect(dialog.textContent).toContain("cả 2 phần của bộ đề");
		expect(screen.getByTestId("edit-deadline-summary").textContent).toContain(
			"0/1 đã nộp",
		);
	});
});
