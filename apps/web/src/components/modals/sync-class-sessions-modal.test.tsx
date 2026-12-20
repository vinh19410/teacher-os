// @vitest-environment jsdom

import type { SyncClassSessionsPreviewResponse } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	lessonRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
	syllabusRow,
} from "@/test/kernel-harness";
import { SyncClassSessionsModal } from "./sync-class-sessions-modal";

const HASH_1 = "a".repeat(64);
const HASH_2 = "b".repeat(64);
const SCHEDULE = JSON.stringify({
	days: [1, 3],
	start: "19:00",
	end: "20:30",
});

function previewFixture(
	overrides: Partial<SyncClassSessionsPreviewResponse["preview"]> = {},
	opts?: { hash?: string; markPastCompleted?: boolean },
): SyncClassSessionsPreviewResponse {
	return {
		ok: true,
		mode: "preview",
		markPastCompleted: opts?.markPastCompleted ?? true,
		todayVN: "2027-01-10",
		cutoffAtISO: "2027-01-10T03:00:00.000Z",
		syncHash: opts?.hash ?? HASH_1,
		preview: {
			source: "class-copy",
			targetSyllabusId: "sy-copy",
			targetSyllabusName: "Giáo trình mẫu",
			isZeroLessonClass: false,
			direction: "grow",
			beforeSessionsTotal: 2,
			afterSessionsTotal: 4,
			beforeTeachingCount: 2,
			afterTeachingCount: 4,
			nonTeachingCount: 1,
			protectedTeachingCount: 1,
			syllabusProgress: {
				doneBefore: 0,
				doneAfter: 1,
				currentBefore: 0,
				currentAfter: 0,
				upcomingBefore: 2,
				upcomingAfter: 3,
			},
			packageImpact: {
				affectedEnrollmentCount: 2,
				beforeMin: 2,
				beforeMax: 2,
				afterMin: 4,
				afterMax: 4,
			},
			addedSessions: [
				{ date: "2027-01-19", time: "19:00", dur: 90, status: "upcoming" },
				{ date: "2027-01-21", time: "19:00", dur: 90, status: "upcoming" },
			],
			trimmedTeachingDates: [],
			trimmedTrailingHolidayDates: [],
			pastUpcomingSessions: [
				{
					date: "2027-01-05",
					time: "19:00",
					dur: 90,
					unmarkedActiveCount: 2,
					willMarkCompleted: opts?.markPastCompleted ?? true,
				},
			],
			protectedSessions: [{ date: "2027-01-05", reason: "past-ended" }],
			preservedRecordingDates: [],
			zoomDeletedDates: [],
			zoomUpdatedCount: 0,
			surplusProjectedDates: [],
			isNoOp: false,
			...overrides,
		},
	};
}

function classSnapshot() {
	return snapshotFixture({
		classes: [
			classRow({
				id: "cl-1",
				name: "Lớp IELTS K1",
				mode: "Trực tuyến",
				syllabusId: "sy-copy",
				schedule: SCHEDULE,
				startDate: "2027-01-05",
				sessionsTotal: 2,
				schedulingMode: "auto",
			}),
		],
		students: [studentRow({ id: "st-1", name: "Học viên A" })],
		enrollments: [
			enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
		],
		lessons: [
			lessonRow({
				id: "l-1",
				classId: "cl-1",
				enrollmentId: "en-1",
				date: "2027-01-05",
			}),
		],
		syllabi: [
			syllabusRow({
				id: "sy-copy",
				name: "Giáo trình mẫu",
				classId: "cl-1",
				totalLessons: 4,
				modules: [
					{
						id: "m-1",
						title: "Module 1",
						description: "",
						lessons: Array.from({ length: 4 }, (_, i) => ({
							id: `sl-${i + 1}`,
							title: `Bài ${i + 1}`,
							objectives: "",
							materials: "",
							kind: "lesson" as const,
							status: "upcoming" as const,
						})),
					},
				],
			}),
		],
	});
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("SyncClassSessionsModal", () => {
	it("previews and applies grow sync with invoice notice and toast", async () => {
		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		const server = startKernelServer(classSnapshot(), (req) => {
			if (
				req.path === "/api/classes/cl-1/curriculum/sync-sessions" &&
				(req.body as { mode?: string })?.mode === "preview"
			) {
				return { status: 200, body: previewFixture() };
			}
			return {
				status: 200,
				body: {
					ok: true,
					mode: "apply",
					applied: true,
					sessionsTotal: 4,
					markedCompletedLessonCount: 2,
					addedTeachingCount: 2,
					trimmedTeachingCount: 0,
					preservedRecordingDates: [],
					updatedPackageCount: 2,
				},
			};
		});

		renderWithKernel(
			<SyncClassSessionsModal open onClose={onClose} classId="cl-1" />,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Đồng bộ buổi học theo giáo trình",
		});
		await within(dialog).findByTestId("sync-preview-invoice-notice");
		const confirmBtn = within(dialog).getByTestId(
			"sync-sessions-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.textContent).toBe("Xác nhận đồng bộ");
		expect(confirmBtn.disabled).toBe(false);

		fireEvent.click(confirmBtn);
		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(toastSpy).toHaveBeenCalledWith(
			"Đã đồng bộ buổi học theo giáo trình.",
		);
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: "/api/classes/cl-1/curriculum/sync-sessions",
				body: {
					mode: "preview",
					source: "class-copy",
					markPastCompleted: true,
				},
			},
			{
				method: "POST",
				path: "/api/classes/cl-1/curriculum/sync-sessions",
				body: {
					mode: "apply",
					source: "class-copy",
					markPastCompleted: true,
					syncHash: HASH_1,
				},
			},
		]);
	});

	it("shows shrink danger CTA, 6-date truncation, preserved recordings without blocking, and zoom warning", async () => {
		const trimmed = [
			"2027-02-02",
			"2027-02-04",
			"2027-02-09",
			"2027-02-11",
			"2027-02-16",
			"2027-02-18",
			"2027-02-23",
			"2027-02-25",
		];
		startKernelServer(classSnapshot(), () => ({
			status: 200,
			body: previewFixture({
				direction: "shrink",
				addedSessions: [],
				trimmedTeachingDates: trimmed,
				preservedRecordingDates: ["2027-02-02"],
				zoomDeletedDates: ["2027-02-04"],
			}),
		}));
		renderWithKernel(
			<SyncClassSessionsModal open onClose={() => {}} classId="cl-1" />,
		);

		const dialog = await screen.findByRole("dialog");
		const removedBox = await within(dialog).findByTestId(
			"sync-preview-removed-dates",
		);
		expect(removedBox.textContent).toContain("+2 buổi khác");
		expect(removedBox.textContent).toContain("Xem tất cả 8 ngày");
		expect(
			within(dialog).getByTestId("sync-preview-preserved-recordings"),
		).toBeTruthy();
		expect(
			within(dialog).getByTestId("sync-preview-zoom-warning").textContent,
		).toContain("video recording đã lưu (nếu có) vẫn được bảo toàn");
		const confirmBtn = within(dialog).getByTestId(
			"sync-sessions-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.textContent).toBe("Xác nhận cắt buổi & đồng bộ");
		expect(confirmBtn.disabled).toBe(false);
	});

	it("disables confirm on isNoOp and maps blocker errors cleanly", async () => {
		let previewReply: { status: number; body: unknown } = {
			status: 200,
			body: previewFixture({ isNoOp: true }),
		};
		startKernelServer(classSnapshot(), () => previewReply);
		renderWithKernel(
			<SyncClassSessionsModal open onClose={() => {}} classId="cl-1" />,
		);

		const dialog = await screen.findByRole("dialog");
		await within(dialog).findByText(/không có thay đổi nào cần áp dụng/);
		expect(
			(
				within(dialog).getByTestId(
					"sync-sessions-confirm-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		const cases: Array<[Record<string, unknown>, RegExp]> = [
			[{ code: "FORBIDDEN" }, /Chỉ giáo viên phụ trách/],
			[{ code: "CLASS_PAUSED" }, /tạm dừng/],
			[{ code: "MANUAL_CLASS_NOT_SUPPORTED" }, /lịch buổi học thủ công/],
			[{ code: "LEGACY_UNDATED_CLASS" }, /dạng cũ/],
			[
				{
					code: "SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS",
					targetLessonCount: 2,
					protectedCount: 4,
					pastUnmarkedCount: 1,
				},
				/4 buổi được bảo vệ/,
			],
			[
				{
					code: "TRIM_DATES_HAVE_ASSIGNMENTS",
					blockingDates: ["2027-02-02"],
				},
				/bài tập giao/,
			],
			[
				{
					code: "TRIM_DATES_HAVE_MATERIALS",
					blockingDates: ["2027-02-04"],
				},
				/tài liệu gắn riêng/,
			],
			[
				{
					code: "TRIM_DATES_HAVE_ABSENCE_SHIFT",
					blockingDates: ["2027-02-09"],
				},
				/dời buổi cá nhân/,
			],
		];

		for (const [body, pattern] of cases) {
			previewReply = { status: 409, body };
			fireEvent.click(within(dialog).getByTestId("sync-mark-past-done-toggle"));
			const alert = await within(dialog).findByRole("alert");
			await waitFor(() => expect(alert.textContent).toMatch(pattern));
		}
	});

	it("locks confirm on SYNC_HASH_MISMATCH until user reloads preview, and preserves reconcile notice across reopen", async () => {
		function Harness() {
			const [open, setOpen] = useState(true);
			return (
				<div>
					<button type="button" onClick={() => setOpen((v) => !v)}>
						Toggle
					</button>
					<SyncClassSessionsModal
						open={open}
						onClose={() => setOpen(false)}
						classId="cl-1"
					/>
				</div>
			);
		}

		let previewCall = 0;
		let applyMode: "hash-error" | "committed" = "hash-error";
		const toastSpy = vi.spyOn(toast, "success");
		startKernelServer(classSnapshot(), (req, srv) => {
			if ((req.body as { mode?: string })?.mode === "preview") {
				previewCall += 1;
				return {
					status: 200,
					body: previewFixture(
						{},
						{ hash: previewCall === 1 ? HASH_1 : HASH_2 },
					),
				};
			}
			if (applyMode === "hash-error") {
				return { status: 409, body: { code: "SYNC_HASH_MISMATCH" } };
			}
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return {
				status: 200,
				body: {
					ok: true,
					mode: "apply",
					applied: true,
					sessionsTotal: 4,
					markedCompletedLessonCount: 0,
					addedTeachingCount: 2,
					trimmedTeachingCount: 0,
					preservedRecordingDates: [],
					updatedPackageCount: 1,
				},
			};
		});

		renderWithKernel(<Harness />);
		const dialog = await screen.findByRole("dialog");
		await within(dialog).findByTestId("sync-preview-invoice-notice");

		fireEvent.click(within(dialog).getByTestId("sync-sessions-confirm-btn"));
		await within(dialog).findByTestId("sync-preview-reload-btn");
		expect(
			(
				within(dialog).getByTestId(
					"sync-sessions-confirm-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		fireEvent.click(within(dialog).getByTestId("sync-preview-reload-btn"));
		await waitFor(() =>
			expect(
				(
					within(dialog).getByTestId(
						"sync-sessions-confirm-btn",
					) as HTMLButtonElement
				).disabled,
			).toBe(false),
		);

		applyMode = "committed";
		fireEvent.click(within(dialog).getByTestId("sync-sessions-confirm-btn"));
		await within(dialog).findByText(/Đã lưu trên máy chủ nhưng chưa tải lại/);
		expect(toastSpy).not.toHaveBeenCalled();

		// Reopen keeps notice / submitBlocked intact.
		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		const reopened = await screen.findByRole("dialog");
		await within(reopened).findByText(/Đã lưu trên máy chủ nhưng chưa tải lại/);
		expect(
			(
				within(reopened).getByTestId(
					"sync-sessions-confirm-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it("P1-3: preserves GENERIC_FAILURE_MESSAGE on unmapped Apply 404, shows outcome-unknown on Apply 500, and keeps Preview fallback on Preview 500", async () => {
		let mode: "preview-500" | "apply-404" | "apply-500" = "preview-500";
		startKernelServer(classSnapshot(), (req) => {
			if ((req.body as { mode?: string })?.mode === "preview") {
				if (mode === "preview-500") {
					return { status: 500, body: {} };
				}
				return { status: 200, body: previewFixture() };
			}
			if (mode === "apply-404") {
				return { status: 404, body: { error: "class not found" } };
			}
			return { status: 500, body: { error: "internal error" } };
		});

		renderWithKernel(
			<SyncClassSessionsModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		const previewAlert = await within(dialog).findByRole("alert");
		expect(previewAlert.textContent).toContain(
			"Không tải được xem trước thay đổi buổi học. Vui lòng thử lại.",
		);

		mode = "apply-404";
		fireEvent.click(within(dialog).getByTestId("sync-preview-reload-btn"));
		await within(dialog).findByTestId("sync-preview-invoice-notice");
		fireEvent.click(within(dialog).getByTestId("sync-sessions-confirm-btn"));
		const apply404Alert = await within(dialog).findByRole("alert");
		expect(apply404Alert.textContent).toContain(
			"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.",
		);
		expect(apply404Alert.textContent).not.toContain("Không tải được xem trước");

		mode = "apply-500";
		fireEvent.click(within(dialog).getByTestId("sync-sessions-confirm-btn"));
		const apply500Notice = await within(dialog).findByText(
			/Không xác định được kết quả/,
		);
		expect(apply500Notice).toBeTruthy();
	});

	it("P2-2: renders disjoint bucket counts for mixed past bucket and shows past-ended protected count when markPastCompleted is false", async () => {
		let markPast = true;
		startKernelServer(classSnapshot(), () => ({
			status: 200,
			body: previewFixture(
				{
					protectedSessions: [{ date: "2027-01-05", reason: "settled" }],
					pastUpcomingSessions: [
						{
							date: "2027-01-05",
							time: "19:00",
							dur: 90,
							unmarkedActiveCount: 1,
							willMarkCompleted: markPast,
						},
					],
				},
				{ markPastCompleted: markPast },
			),
		}));

		renderWithKernel(
			<SyncClassSessionsModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		await within(dialog).findByText(
			"Đã học / đã điểm danh (giữ nguyên): 0 buổi",
		);
		expect(
			within(dialog).getByText("Quá khứ sẽ đánh dấu Đã học: 1 buổi"),
		).toBeTruthy();

		markPast = false;
		fireEvent.click(within(dialog).getByTestId("sync-mark-past-done-toggle"));
		await within(dialog).findByText(
			"Quá khứ giữ Sắp tới (được bảo vệ): 1 buổi",
		);
		expect(
			within(dialog).getByText("Quá khứ sẽ đánh dấu Đã học: 0 buổi"),
		).toBeTruthy();
		expect(
			within(dialog).getByText("Đã học / đã điểm danh (giữ nguyên): 0 buổi"),
		).toBeTruthy();
	});
});
