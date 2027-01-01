// @vitest-environment jsdom
import { CLASS_ASSIGNMENT_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import type { ClassAssignment } from "@/lib/mock-data";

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

import { RecallClassAssignmentModal } from "./recall-class-assignment-modal";

const baseAssignment: ClassAssignment = {
	id: "ca-1",
	classId: "cl-1",
	promptId: "pr-1",
	title: "IELTS Bridge W5 · Writing Practice 1",
	due: "2030-12-08",
	dueAt: "2030-12-08T16:59:00.000Z",
	sessionDate: "2026-12-07",
	inProgressCount: 0,
	note: "",
	createdAt: "2026-12-07T08:00:00.000Z",
	targets: [
		{ studentId: "st-1", submittedAt: null },
		{ studentId: "st-2", submittedAt: null },
	],
};

beforeEach(() => {
	mocks.classAssignments = [];
	mocks.dispatch.mockReset();
	mocks.refresh.mockReset();
	mocks.toastSuccess.mockReset();
});

afterEach(() => {
	cleanup();
});

describe("RecallClassAssignmentModal", () => {
	it("renders metadata, supports 0/0 targets, and shows amber warning when inProgressCount > 0", () => {
		render(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, inProgressCount: 2 }}
				className="IELTS 7.0 Tối"
				onClose={vi.fn()}
			/>,
		);

		const dialog = screen.getByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		expect(dialog.textContent).toContain(baseAssignment.title);
		expect(dialog.textContent).toContain("Lớp IELTS 7.0 Tối");
		expect(dialog.textContent).toContain("0/2 đã nộp");
		expect(
			within(dialog).getByTestId("recall-in-progress-warning").textContent,
		).toContain("2 học viên đang làm dở");

		cleanup();
		render(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, targets: [], inProgressCount: 0 }}
				onClose={vi.fn()}
			/>,
		);
		const zeroDialog = screen.getByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		expect(zeroDialog.textContent).toContain("0/0 đã nộp");
		expect(
			within(zeroDialog).queryByTestId("recall-in-progress-warning"),
		).toBeNull();
	});

	it("dispatches recall-class-assignment, shows draft count toast, and calls onRecalled + onClose on refreshed", async () => {
		const onClose = vi.fn();
		const onRecalled = vi.fn();
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			id: "ca-1",
			deletedDraftCount: 1,
		});

		render(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, inProgressCount: 1 }}
				onClose={onClose}
				onRecalled={onRecalled}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(mocks.dispatch).toHaveBeenCalledWith({
				type: "recall-class-assignment",
				classId: "cl-1",
				assignmentId: "ca-1",
			});
		});
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			"Đã thu hồi bài tập và xoá 1 bản làm dở.",
		);
		expect(onRecalled).toHaveBeenCalledWith("ca-1");
		expect(onClose).toHaveBeenCalled();
	});

	it("hides confirm button, switches cancel to Đóng, and auto-refreshes on 409 HAS_SUBMISSIONS or 404", async () => {
		mocks.refresh.mockResolvedValue(true);
		mocks.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			code: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
			error: new HttpError(409, "has submissions", {
				code: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
			}),
		});

		const { rerender } = render(
			<RecallClassAssignmentModal
				open
				assignment={baseAssignment}
				onClose={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(screen.getByRole("alert").textContent).toContain(
				"đã có học viên nộp bài",
			);
		});
		expect(mocks.refresh).toHaveBeenCalledTimes(1);
		expect(
			screen.queryByRole("button", { name: "Thu hồi bài tập" }),
		).toBeNull();
		expect(screen.getAllByRole("button", { name: "Đóng" })).toHaveLength(2);

		// Switching to another assignment resets terminal error state
		rerender(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, id: "ca-2", title: "Assignment 2" }}
				onClose={vi.fn()}
			/>,
		);
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.getByRole("button", { name: "Thu hồi bài tập" }),
		).toBeTruthy();

		// 404 without code also refreshes & blocks replay
		mocks.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 404,
			error: new HttpError(404, "not found"),
		});
		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(screen.getByRole("alert").textContent).toContain(
				"đã được thu hồi trước đó",
			);
		});
		expect(mocks.refresh).toHaveBeenCalledTimes(2);
		expect(
			screen.queryByRole("button", { name: "Thu hồi bài tập" }),
		).toBeNull();
	});

	it("surfaces committed/unknown reconcile notice and locks close while saving", async () => {
		const onClose = vi.fn();
		const onRecalled = vi.fn();
		let resolveDispatch!: (v: unknown) => void;
		mocks.dispatch.mockReturnValue(
			new Promise((resolve) => {
				resolveDispatch = resolve;
			}),
		);
		mocks.refresh.mockResolvedValue(true);

		render(
			<RecallClassAssignmentModal
				open
				assignment={baseAssignment}
				onClose={onClose}
				onRecalled={onRecalled}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		expect(screen.getByRole("button", { name: "Đang thu hồi…" })).toBeTruthy();

		// Escape while saving must NOT close
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();

		resolveDispatch({ kind: "outcome-unknown", error: new Error("timeout") });
		const reconcileBtn = await screen.findByRole("button", {
			name: "Tải lại & kiểm tra",
		});
		fireEvent.click(reconcileBtn);
		await waitFor(() => {
			expect(mocks.refresh).toHaveBeenCalled();
		});
		expect(onRecalled).toHaveBeenCalledWith("ca-1");
		expect(onClose).toHaveBeenCalled();
	});

	it("shows generic success toast when deletedDraftCount is 0 and locks terminal 403 without extra refresh", async () => {
		const onClose = vi.fn();
		const onRecalled = vi.fn();
		mocks.dispatch.mockResolvedValueOnce({
			kind: "refreshed",
			id: "ca-1",
			deletedDraftCount: 0,
		});

		const { rerender } = render(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, inProgressCount: 0 }}
				onClose={onClose}
				onRecalled={onRecalled}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(mocks.toastSuccess).toHaveBeenCalledWith("Đã thu hồi bài tập.");
		});

		mocks.dispatch.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 403,
			code: "FORBIDDEN",
			error: new HttpError(403, "forbidden", { code: "FORBIDDEN" }),
		});
		rerender(
			<RecallClassAssignmentModal
				open
				assignment={{ ...baseAssignment, id: "ca-3" }}
				onClose={onClose}
				onRecalled={onRecalled}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(screen.getByRole("alert").textContent).toContain(
				"Bạn không có quyền thu hồi bài tập này.",
			);
		});
		expect(mocks.refresh).not.toHaveBeenCalled();
		expect(
			screen.queryByRole("button", { name: "Thu hồi bài tập" }),
		).toBeNull();
		expect(screen.getAllByRole("button", { name: "Đóng" })).toHaveLength(2);
	});

	it("recalls the whole test from any one of its parts", async () => {
		const part = (position: number): ClassAssignment => ({
			...baseAssignment,
			id: `k-${position}`,
			testDelivery: { key: "k", title: "Đề giữa kỳ", position },
		});
		mocks.classAssignments = [part(0), part(1)];
		mocks.dispatch.mockResolvedValue({ kind: "refreshed", deleted: 2 });
		const onRecalled = vi.fn();
		render(
			<RecallClassAssignmentModal
				open
				assignment={part(1)}
				onClose={vi.fn()}
				onRecalled={onRecalled}
			/>,
		);
		const dialog = screen.getByRole("dialog", {
			name: "Thu hồi bộ đề đã giao?",
		});
		expect(dialog.textContent).toContain("Cả 2 phần của bộ đề");
		expect(dialog.textContent).toContain("Đề giữa kỳ");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thu hồi bộ đề" }),
		);
		await waitFor(() => expect(onRecalled).toHaveBeenCalledWith("k-1"));
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "recall-class-assignment",
			classId: "cl-1",
			assignmentId: "k-0",
			deliveryKey: "k",
		});
	});
});
