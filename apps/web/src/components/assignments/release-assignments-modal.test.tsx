// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import type { ClassAssignment } from "@/lib/mock-data";

const mocks = vi.hoisted(() => ({
	dispatch: vi.fn(),
	refresh: vi.fn(),
	toastSuccess: vi.fn(),
	toastWarning: vi.fn(),
	classAssignments: [] as unknown[],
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
		warning: mocks.toastWarning,
		error: vi.fn(),
		info: vi.fn(),
	},
}));

import { ReleaseAssignmentsModal } from "./release-assignments-modal";

function paper(
	id: string,
	patch: Partial<ClassAssignment> = {},
): ClassAssignment {
	return {
		id,
		classId: "cl-1",
		promptId: `p-${id}`,
		title: `Đề ${id}`,
		due: "2030-12-01",
		dueAt: "2030-12-01T16:59:00.000Z",
		sessionDate: "2030-11-30",
		examLock: { opensAt: "2030-11-30T12:00:00.000Z" },
		note: "",
		createdAt: "2030-11-20T08:00:00.000Z",
		targets: [{ studentId: "st-1", submittedAt: null }],
		...patch,
	};
}

function open(assignment: ClassAssignment, others: ClassAssignment[] = []) {
	mocks.classAssignments = [assignment, ...others];
	const onClose = vi.fn();
	render(
		<ReleaseAssignmentsModal
			assignment={assignment}
			className="IELTS 7.0"
			onClose={onClose}
		/>,
	);
	return { onClose };
}

beforeEach(() => {
	mocks.dispatch.mockReset();
	mocks.refresh.mockReset();
	mocks.toastSuccess.mockReset();
});
afterEach(cleanup);

describe("ReleaseAssignmentsModal", () => {
	it("preselects every locked paper of the session and opens only the ones left checked", async () => {
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			releasedIds: ["a", "b"],
			notifiedStudentCount: 1,
		});
		const { onClose } = open(paper("a"), [
			paper("b"),
			paper("c"),
			paper("opened", { examLock: null }),
			paper("other-session", { sessionDate: "2030-12-20" }),
			paper("other-class", { classId: "cl-2" }),
		]);

		expect(screen.getAllByRole("checkbox")).toHaveLength(3);
		expect(screen.getByRole("dialog").textContent).toContain(
			"Tự mở lúc 19:00 30/11/2030",
		);
		fireEvent.click(screen.getByRole("checkbox", { name: /Đề c/ }));
		fireEvent.click(screen.getByRole("button", { name: "Mở 2 bài" }));

		await waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "release-class-assignments",
			classId: "cl-1",
			assignmentIds: ["a", "b"],
		});
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			"Đã mở 2 bài và gửi thông báo cho 1 học viên.",
		);
	});

	it("says so when the paper had already opened", async () => {
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			releasedIds: [],
			notifiedStudentCount: 0,
		});
		open(paper("a"));
		expect(screen.queryByRole("checkbox")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Mở bài ngay" }));
		await waitFor(() =>
			expect(mocks.toastSuccess).toHaveBeenCalledWith(
				"Bài đã được mở trước đó.",
			),
		);
	});

	it("tells the teacher when nobody was notified", async () => {
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			releasedIds: ["a"],
			notifiedStudentCount: 0,
		});
		open(paper("a"));
		fireEvent.click(screen.getByRole("button", { name: "Mở bài ngay" }));
		await waitFor(() =>
			expect(mocks.toastWarning).toHaveBeenCalledWith(
				"Đã mở 1 bài nhưng chưa học viên nào nhận thông báo. Bạn nhắn lớp giúp nhé.",
			),
		);
		expect(mocks.toastSuccess).not.toHaveBeenCalled();
	});

	it("warns that an overdue deadline moves to the end of today", () => {
		open(
			paper("a", {
				examLock: { opensAt: null },
				due: "2020-01-01",
				dueAt: "2020-01-01T16:59:00.000Z",
			}),
		);
		expect(screen.getByRole("dialog").textContent).toContain("Chờ bạn mở");
		expect(screen.getByTestId("release-overdue-note").textContent).toContain(
			"23:59 hôm nay",
		);
	});

	it("keeps the dialog open and stops offering to open when a paper is gone", async () => {
		mocks.refresh.mockResolvedValue(true);
		mocks.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 404,
			code: "ASSIGNMENT_NOT_FOUND",
			error: new HttpError(404, "ASSIGNMENT_NOT_FOUND"),
		});
		const { onClose } = open(paper("a"));
		fireEvent.click(screen.getByRole("button", { name: "Mở bài ngay" }));
		expect((await screen.findByRole("alert")).textContent).toContain(
			"chưa mở bài nào",
		);
		expect(screen.queryByTestId("release-confirm-btn")).toBeNull();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("offers a test as one paper and opens all of its parts", async () => {
		const part = (position: number) =>
			paper(`k${position}`, {
				testDelivery: { key: "k", title: "Đề tổng hợp", position },
			});
		mocks.dispatch.mockResolvedValue({
			kind: "refreshed",
			releasedIds: ["k0", "k1", "a"],
			notifiedStudentCount: 1,
		});
		open(part(1), [part(0), paper("a")]);
		expect(screen.getAllByRole("checkbox")).toHaveLength(2);
		expect(screen.getByRole("dialog").textContent).toContain(
			"Cả 2 phần cùng mở",
		);
		fireEvent.click(screen.getByRole("button", { name: "Mở 2 bài" }));
		await waitFor(() =>
			expect(mocks.toastSuccess).toHaveBeenCalledWith(
				"Đã mở 2 bài và gửi thông báo cho 1 học viên.",
			),
		);
		expect(mocks.dispatch).toHaveBeenCalledWith({
			type: "release-class-assignments",
			classId: "cl-1",
			assignmentIds: ["k0", "a"],
		});
	});
});
