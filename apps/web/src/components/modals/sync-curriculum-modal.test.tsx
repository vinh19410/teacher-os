// @vitest-environment jsdom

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
import { itFollowsTheKernelFormContract } from "@/test/kernel-form-contract";
import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	syllabusRow,
} from "@/test/kernel-harness";
import { SyncCurriculumModal } from "./sync-curriculum-modal";

const makeLesson = (id: string, title: string) => ({
	id,
	title,
	objectives: "",
	materials: "",
	kind: "lesson" as const,
	status: "upcoming" as const,
});

const outOfSyncSnapshot = (opts?: {
	sessionsTotal?: number;
	templateLessonCount?: number;
}) => {
	const templateLessonCount = opts?.templateLessonCount ?? 2;
	const tplLessons = Array.from({ length: templateLessonCount }, (_, i) =>
		makeLesson(`tl-${i + 1}`, `Template Lesson ${i + 1}`),
	);
	return snapshotFixture({
		classes: [
			classRow({
				id: "cl-1",
				name: "IELTS Writing",
				syllabusId: "sy-copy",
				sessionsTotal: opts?.sessionsTotal ?? 1,
			}),
		],
		syllabi: [
			syllabusRow({
				id: "sy-tpl",
				name: "Template Gốc",
				totalLessons: templateLessonCount,
				modules: [
					{
						id: "m-t1",
						title: "Module 1",
						description: "",
						lessons: tplLessons,
					},
				],
			}),
			syllabusRow({
				id: "sy-copy",
				name: "Template Gốc",
				classId: "cl-1",
				sourceTemplateId: "sy-tpl",
				totalLessons: 1,
				modules: [
					{
						id: "m-c1",
						title: "Module 1",
						description: "",
						lessons: [makeLesson("cl-l1", "Old Copy Lesson")],
					},
				],
			}),
		],
	});
};

const missingSourceSnapshot = () =>
	snapshotFixture({
		classes: [
			classRow({
				id: "cl-1",
				name: "IELTS Writing",
				syllabusId: "sy-copy",
				sessionsTotal: 1,
			}),
		],
		syllabi: [
			syllabusRow({
				id: "sy-a",
				name: "Template A",
				totalLessons: 2,
				modules: [
					{
						id: "m-a1",
						title: "Module A",
						description: "",
						lessons: [makeLesson("la-1", "A1"), makeLesson("la-2", "A2")],
					},
				],
			}),
			syllabusRow({
				id: "sy-b",
				name: "Template B",
				totalLessons: 1,
				modules: [
					{
						id: "m-b1",
						title: "Module B",
						description: "",
						lessons: [makeLesson("lb-1", "B1")],
					},
				],
			}),
			syllabusRow({
				id: "sy-copy",
				name: "Orphan Copy",
				classId: "cl-1",
				sourceTemplateId: "sy-deleted",
				totalLessons: 1,
				modules: [
					{
						id: "m-c1",
						title: "Module 1",
						description: "",
						lessons: [makeLesson("lc-1", "Old Lesson")],
					},
				],
			}),
		],
	});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("SyncCurriculumModal", () => {
	describe("linked source template contract", () => {
		itFollowsTheKernelFormContract({
			snapshot: outOfSyncSnapshot,
			render: (onClose) => (
				<SyncCurriculumModal open onClose={onClose} classId="cl-1" />
			),
			submit: "Đồng bộ lại",
			expectedWrite: {
				path: "/api/classes/cl-1/curriculum/sync",
				body: {},
			},
		});
	});

	describe("missing source template contract", () => {
		itFollowsTheKernelFormContract({
			snapshot: missingSourceSnapshot,
			render: (onClose) => (
				<SyncCurriculumModal open onClose={onClose} classId="cl-1" />
			),
			submit: "Đồng bộ giáo trình",
			expectedWrite: {
				path: "/api/classes/cl-1/curriculum/sync",
				body: { templateId: "sy-a" },
			},
		});
	});

	it("renders out-of-sync summary with lesson count transition and updates projected sessionsTotal bullet when no real sessions", async () => {
		startKernelServer(
			outOfSyncSnapshot({ sessionsTotal: 1, templateLessonCount: 2 }),
		);
		renderWithKernel(
			<SyncCurriculumModal
				open
				onClose={() => {}}
				classId="cl-1"
				hasRealSessions={false}
			/>,
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Đồng bộ lại giáo trình?",
		});
		expect(dialog.textContent).toContain(
			'Lớp "IELTS Writing" sẽ đồng bộ lại theo template "Template Gốc" (1 buổi → 2 buổi).',
		);
		expect(dialog.textContent).toContain(
			"Tiến độ bài học (Đã học / Đang học / Sắp tới) được giữ nguyên theo thứ tự buổi 1..N.",
		);
		expect(dialog.textContent).toContain(
			"Tổng số buổi dự kiến của lớp sẽ cập nhật thành 2 buổi.",
		);
		expect(dialog.textContent).not.toContain("Lớp đã có lịch buổi học thực tế");
	});

	it("shows hasRealSessions warning instead of sessionsTotal update when class already has real sessions", async () => {
		startKernelServer(
			outOfSyncSnapshot({ sessionsTotal: 1, templateLessonCount: 2 }),
		);
		renderWithKernel(
			<SyncCurriculumModal
				open
				onClose={() => {}}
				classId="cl-1"
				hasRealSessions
			/>,
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Đồng bộ lại giáo trình?",
		});
		expect(dialog.textContent).toContain(
			"Lưu ý: Lớp đã có lịch buổi học thực tế (1 buổi) — lịch điểm danh và gói buổi của học viên vẫn giữ nguyên.",
		);
		expect(dialog.textContent).not.toContain(
			"Tổng số buổi dự kiến của lớp sẽ cập nhật",
		);
	});

	it("omits arrow in lesson count when copy and template have the same lesson count", async () => {
		startKernelServer(
			outOfSyncSnapshot({ sessionsTotal: 1, templateLessonCount: 1 }),
		);
		renderWithKernel(
			<SyncCurriculumModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain(
			'Lớp "IELTS Writing" sẽ đồng bộ lại theo template "Template Gốc" (1 buổi).',
		);
		expect(dialog.textContent).not.toContain("→");
		expect(dialog.textContent).not.toContain(
			"Tổng số buổi dự kiến của lớp sẽ cập nhật",
		);
	});

	it("picks a replacement template when source template was deleted and shows toast on success", async () => {
		const server = startKernelServer(missingSourceSnapshot());
		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		renderWithKernel(
			<SyncCurriculumModal open onClose={onClose} classId="cl-1" />,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Đồng bộ giáo trình từ template khác",
		});
		expect(dialog.textContent).toContain(
			'Template gốc của lớp "IELTS Writing" đã bị xóa',
		);
		expect(dialog.textContent).toContain("theo template đã chọn");
		expect(
			within(dialog)
				.getAllByRole("option")
				.map((o) => o.textContent),
		).toEqual(["Template A · 2 buổi", "Template B · 1 buổi"]);

		fireEvent.change(within(dialog).getByRole("combobox"), {
			target: { value: "sy-b" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Đồng bộ giáo trình" }),
		);

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: "/api/classes/cl-1/curriculum/sync",
				body: { templateId: "sy-b" },
			},
		]);
		expect(toastSpy).toHaveBeenCalledWith("Đã đồng bộ giáo trình.");
	});

	it("disables submit in missing-source mode when no templates exist", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", syllabusId: "sy-copy" })],
				syllabi: [
					syllabusRow({
						id: "sy-copy",
						name: "Orphan Copy",
						classId: "cl-1",
						sourceTemplateId: null,
					}),
				],
			}),
		);
		renderWithKernel(
			<SyncCurriculumModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		const submitBtn = within(dialog).getByRole("button", {
			name: "Đồng bộ giáo trình",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);
	});

	it("maps all allowlisted sync error codes to Vietnamese alerts", async () => {
		const cases: Array<[string, string]> = [
			[
				"MANUAL_SESSIONS_EXIST",
				"Lớp đã có buổi học thủ công. Vui lòng xóa các buổi chưa học trước khi đồng bộ giáo trình.",
			],
			[
				"CURRICULUM_EMPTY_TEMPLATE",
				"Template chưa có bài học nào. Vui lòng thêm ít nhất 1 bài học trước khi đồng bộ.",
			],
			[
				"CURRICULUM_TOO_MANY_LESSONS",
				"Template vượt quá giới hạn 52 buổi học của lớp.",
			],
			["CURRICULUM_TEMPLATE_TOO_LARGE", "Template quá lớn để đồng bộ."],
			[
				"CURRICULUM_MATERIAL_NOT_FOUND",
				"Một số tài liệu gắn trong template không còn tồn tại trong ngân hàng tài liệu.",
			],
			["CURRICULUM_NOT_FOUND", "Lớp chưa có giáo trình để đồng bộ."],
			[
				"CURRICULUM_SOURCE_TEMPLATE_MISSING",
				"Template gốc đã bị xóa. Vui lòng chọn template khác để đồng bộ.",
			],
		];

		let nextCode = cases[0][0];
		startKernelServer(outOfSyncSnapshot(), () => ({
			status: 422,
			body: { code: nextCode },
		}));
		renderWithKernel(
			<SyncCurriculumModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		const submitBtn = within(dialog).getByRole("button", {
			name: "Đồng bộ lại",
		});

		for (const [code, expectedMessage] of cases) {
			nextCode = code;
			fireEvent.click(submitBtn);
			const alert = await within(dialog).findByRole("alert");
			await waitFor(() => expect(alert.textContent).toBe(expectedMessage));
		}
	});

	it("clears alert error on reopen without wiping reconcile notice / submitBlocked", async () => {
		function Harness() {
			const [open, setOpen] = useState(true);
			return (
				<div>
					<button type="button" onClick={() => setOpen((v) => !v)}>
						Toggle
					</button>
					<SyncCurriculumModal
						open={open}
						onClose={() => setOpen(false)}
						classId="cl-1"
					/>
				</div>
			);
		}

		let failWrite = true;
		startKernelServer(outOfSyncSnapshot(), (_req, srv) => {
			if (failWrite) {
				return {
					status: 409,
					body: {
						code: "MANUAL_SESSIONS_EXIST",
					},
				};
			}
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return undefined;
		});
		renderWithKernel(<Harness />);
		let dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Đồng bộ lại" }),
		);
		expect((await within(dialog).findByRole("alert")).textContent).toContain(
			"Lớp đã có buổi học thủ công",
		);

		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		dialog = await screen.findByRole("dialog");
		expect(within(dialog).queryByRole("alert")).toBeNull();

		failWrite = false;
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Đồng bộ lại" }),
		);
		await waitFor(() =>
			expect(
				(
					within(dialog).getByRole("button", {
						name: "Đồng bộ lại",
					}) as HTMLButtonElement
				).disabled,
			).toBe(true),
		);

		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
		dialog = await screen.findByRole("dialog");
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Đồng bộ lại",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it("supports switching templates when source still exists, atomic preview/apply with AbortController, and Checkbox 2 focus preservation", async () => {
		const HASH_A = "a".repeat(64);
		const HASH_B = "b".repeat(64);
		const previewSignals: AbortSignal[] = [];
		const snap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "Lớp IELTS Mẫu",
					syllabusId: "sy-copy",
					schedule: JSON.stringify({
						days: [1, 3],
						start: "19:00",
						end: "20:30",
					}),
					startDate: "2027-01-05",
					sessionsTotal: 2,
					schedulingMode: "auto",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-orig",
					name: "Template Gốc",
					totalLessons: 2,
					modules: [
						{
							id: "m-o",
							title: "M1",
							description: "",
							lessons: [makeLesson("lo-1", "O1"), makeLesson("lo-2", "O2")],
						},
					],
				}),
				syllabusRow({
					id: "sy-new",
					name: "Template Mới",
					totalLessons: 4,
					modules: [
						{
							id: "m-n",
							title: "M1",
							description: "",
							lessons: [
								makeLesson("ln-1", "N1"),
								makeLesson("ln-2", "N2"),
								makeLesson("ln-3", "N3"),
								makeLesson("ln-4", "N4"),
							],
						},
					],
				}),
				syllabusRow({
					id: "sy-copy",
					name: "Template Gốc",
					classId: "cl-1",
					sourceTemplateId: "sy-orig",
					totalLessons: 2,
					modules: [
						{
							id: "m-c",
							title: "M1",
							description: "",
							lessons: [makeLesson("lc-1", "O1"), makeLesson("lc-2", "O2")],
						},
					],
				}),
			],
		});

		const realFetch = globalThis.fetch;
		const writes: Array<{ path: string; body: unknown }> = [];
		let previewCount = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				if (url.pathname === "/api/kernel") {
					return new Response(JSON.stringify(snap), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				if (url.pathname === "/api/teacher-notifications") {
					return new Response(JSON.stringify({ items: [], unread: 0 }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				const body =
					typeof init?.body === "string"
						? (JSON.parse(init.body) as {
								mode?: string;
								markPastCompleted?: boolean;
							})
						: null;
				writes.push({ path: url.pathname, body });
				if (url.pathname.endsWith("/sync-sessions")) {
					if (init?.signal) previewSignals.push(init.signal);
					previewCount += 1;
					const hash = previewCount === 1 ? HASH_A : HASH_B;
					return new Response(
						JSON.stringify({
							ok: true,
							mode: "preview",
							markPastCompleted: body?.markPastCompleted ?? true,
							todayVN: "2027-01-10",
							cutoffAtISO: "2027-01-10T03:00:00.000Z",
							syncHash: hash,
							preview: {
								source: "template",
								targetSyllabusId: "sy-new",
								targetSyllabusName: "Template Mới",
								isZeroLessonClass: false,
								direction: "grow",
								beforeSessionsTotal: 2,
								afterSessionsTotal: 4,
								beforeTeachingCount: 2,
								afterTeachingCount: 4,
								nonTeachingCount: 0,
								protectedTeachingCount: 0,
								syllabusProgress: {
									doneBefore: 0,
									doneAfter: 0,
									currentBefore: 0,
									currentAfter: 0,
									upcomingBefore: 2,
									upcomingAfter: 4,
								},
								packageImpact: {
									affectedEnrollmentCount: 0,
									beforeMin: null,
									beforeMax: null,
									afterMin: null,
									afterMax: null,
								},
								addedSessions: [],
								trimmedTeachingDates: [],
								trimmedTrailingHolidayDates: [],
								pastUpcomingSessions: [],
								protectedSessions: [],
								preservedRecordingDates: [],
								zoomDeletedDates: [],
								zoomUpdatedCount: 0,
								surplusProjectedDates: [],
								isNoOp: false,
							},
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(JSON.stringify({ ok: true, id: "sy-copy" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}),
		);

		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		renderWithKernel(
			<SyncCurriculumModal
				open
				onClose={onClose}
				classId="cl-1"
				initialSourceMode="replace"
			/>,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Đổi giáo trình từ template khác",
		});
		expect(
			within(dialog)
				.getAllByRole("option")
				.map((o) => o.textContent),
		).toEqual([
			"Template Gốc (Template gốc) · 2 buổi",
			"Template Mới · 4 buổi",
		]);

		const syncToggle = within(dialog).getByTestId(
			"sync-sessions-toggle",
		) as HTMLInputElement;
		expect(syncToggle.checked).toBe(false);
		fireEvent.click(syncToggle);
		expect(syncToggle.checked).toBe(true);
		expect(
			(
				within(dialog).getByTestId(
					"sync-mark-past-done-toggle",
				) as HTMLInputElement
			).checked,
		).toBe(true);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xem trước thay đổi" }),
		);
		const previewDialog = await screen.findByRole("dialog", {
			name: "Xem trước đồng bộ giáo trình & buổi học",
		});
		await within(previewDialog).findByTestId("sync-preview-invoice-notice");

		const cb2 = within(previewDialog).getByTestId(
			"sync-mark-past-done-toggle",
		) as HTMLInputElement;
		cb2.focus();
		fireEvent.click(cb2);
		expect(document.activeElement).toBe(cb2);
		await waitFor(() => expect(previewCount).toBe(2));
		expect(previewSignals[0]?.aborted).toBe(true);

		fireEvent.click(
			within(previewDialog).getByTestId("sync-sessions-confirm-btn"),
		);
		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(toastSpy).toHaveBeenCalledWith("Đã đồng bộ giáo trình và buổi học.");
		expect(writes.at(-1)).toEqual({
			path: "/api/classes/cl-1/curriculum/sync",
			body: {
				templateId: "sy-new",
				syncSessions: true,
				markPastCompleted: false,
				syncHash: HASH_B,
			},
		});
		globalThis.fetch = realFetch;
	});

	it("disables syncSessions checkbox for TA, paused, manual, and legacy classes", async () => {
		const scenarios: Array<{
			props: Partial<Parameters<typeof SyncCurriculumModal>[0]>;
			pattern: RegExp;
		}> = [
			{ props: { canSyncSessions: false }, pattern: /Chỉ giáo viên phụ trách/ },
			{ props: { isPaused: true }, pattern: /tạm dừng/ },
			{ props: { isManual: true }, pattern: /lịch thủ công/ },
			{ props: { isLegacySchedule: true }, pattern: /dạng cũ/ },
		];

		for (const sc of scenarios) {
			cleanup();
			startKernelServer(outOfSyncSnapshot());
			renderWithKernel(
				<SyncCurriculumModal
					open
					onClose={() => {}}
					classId="cl-1"
					{...sc.props}
				/>,
			);
			const dialog = await screen.findByRole("dialog");
			const cb = within(dialog).getByTestId(
				"sync-sessions-toggle",
			) as HTMLInputElement;
			expect(cb.disabled).toBe(true);
			expect(dialog.textContent).toMatch(sc.pattern);
		}
	});

	it("P1-4: omits templateId on source-mode Preview and switches to replace mode after refresh on CURRICULUM_SOURCE_TEMPLATE_MISSING", async () => {
		const snap = outOfSyncSnapshot({
			sessionsTotal: 1,
			templateLessonCount: 2,
		});
		snap.classes[0] = {
			...snap.classes[0],
			schedule: JSON.stringify({ days: [1, 3], start: "19:00", end: "20:30" }),
			startDate: "2027-01-05",
			schedulingMode: "auto",
		};
		const server = startKernelServer(snap, (req) => {
			if (req.path === "/api/classes/cl-1/curriculum/sync-sessions") {
				return {
					status: 422,
					body: { code: "CURRICULUM_SOURCE_TEMPLATE_MISSING" },
				};
			}
			return undefined;
		});

		renderWithKernel(
			<SyncCurriculumModal
				open
				onClose={() => {}}
				classId="cl-1"
				hasRealSessions
				initialSourceMode="source"
			/>,
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Đồng bộ lại giáo trình?",
		});
		expect(
			dialog.textContent?.includes(
				"lịch điểm danh và gói buổi của học viên vẫn giữ nguyên",
			),
		).toBe(true);

		// P2-3: toggling Checkbox 1 ON hides #700 SyncBullets.
		fireEvent.click(within(dialog).getByTestId("sync-sessions-toggle"));
		expect(
			dialog.textContent?.includes(
				"lịch điểm danh và gói buổi của học viên vẫn giữ nguyên",
			),
		).toBe(false);

		const loadsBefore = server.snapshotLoads;
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xem trước thay đổi" }),
		);

		const alert = await within(dialog).findByRole("alert");
		expect(alert.textContent).toBe(
			"Template gốc đã bị xóa. Vui lòng chọn template khác để đồng bộ.",
		);
		await waitFor(() =>
			expect(server.snapshotLoads).toBeGreaterThan(loadsBefore),
		);
		expect(within(dialog).getByRole("combobox")).toBeTruthy();
		expect(server.writes[0]).toEqual({
			method: "POST",
			path: "/api/classes/cl-1/curriculum/sync-sessions",
			body: {
				mode: "preview",
				source: "template",
				markPastCompleted: true,
			},
		});
		expect(server.writes[0]?.body).not.toHaveProperty("templateId");
	});

	it("P1-3 & P2-3: disables Step 2 confirm on isNoOp and preserves GENERIC_FAILURE_MESSAGE on unmapped Apply 404", async () => {
		const HASH_A = "c".repeat(64);
		let previewNoOp = true;
		startKernelServer(
			outOfSyncSnapshot({ sessionsTotal: 2, templateLessonCount: 2 }),
			(req) => {
				if (req.path === "/api/classes/cl-1/curriculum/sync-sessions") {
					return {
						status: 200,
						body: {
							ok: true,
							mode: "preview",
							markPastCompleted: true,
							todayVN: "2027-01-10",
							cutoffAtISO: "2027-01-10T03:00:00.000Z",
							syncHash: HASH_A,
							preview: {
								source: "template",
								targetSyllabusId: "sy-tpl",
								targetSyllabusName: "Template Gốc",
								isZeroLessonClass: false,
								direction: "same",
								beforeSessionsTotal: 2,
								afterSessionsTotal: 2,
								beforeTeachingCount: 2,
								afterTeachingCount: 2,
								nonTeachingCount: 0,
								protectedTeachingCount: 0,
								syllabusProgress: {
									doneBefore: 0,
									doneAfter: 0,
									currentBefore: 0,
									currentAfter: 0,
									upcomingBefore: 2,
									upcomingAfter: 2,
								},
								packageImpact: {
									affectedEnrollmentCount: 0,
									beforeMin: null,
									beforeMax: null,
									afterMin: null,
									afterMax: null,
								},
								addedSessions: [],
								trimmedTeachingDates: [],
								trimmedTrailingHolidayDates: [],
								pastUpcomingSessions: [],
								protectedSessions: [],
								preservedRecordingDates: [],
								zoomDeletedDates: [],
								zoomUpdatedCount: 0,
								surplusProjectedDates: [],
								isNoOp: previewNoOp,
							},
						},
					};
				}
				return { status: 404, body: { error: "class not found" } };
			},
		);

		renderWithKernel(
			<SyncCurriculumModal open onClose={() => {}} classId="cl-1" />,
		);
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByTestId("sync-sessions-toggle"));
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xem trước thay đổi" }),
		);

		const previewDialog = await screen.findByRole("dialog", {
			name: "Xem trước đồng bộ giáo trình & buổi học",
		});
		await within(previewDialog).findByTestId("sync-preview-invoice-notice");
		expect(
			(
				within(previewDialog).getByTestId(
					"sync-sessions-confirm-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		previewNoOp = false;
		fireEvent.click(
			within(previewDialog).getByTestId("sync-mark-past-done-toggle"),
		);
		await waitFor(() =>
			expect(
				(
					within(previewDialog).getByTestId(
						"sync-sessions-confirm-btn",
					) as HTMLButtonElement
				).disabled,
			).toBe(false),
		);
		fireEvent.click(
			within(previewDialog).getByTestId("sync-sessions-confirm-btn"),
		);
		const alert = await within(previewDialog).findByRole("alert");
		expect(alert.textContent).toContain(
			"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.",
		);
		expect(alert.textContent).not.toContain("Không tải được xem trước");
	});
});
