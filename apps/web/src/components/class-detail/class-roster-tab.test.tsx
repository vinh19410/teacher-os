// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { mapKernelSnapshot } from "@/lib/repos/kernel";
import type { RosterDebt } from "@/lib/tuition-from-kernel";
import {
	classRow,
	enrollmentRow,
	snapshotFixture,
	studentRow,
} from "@/test/kernel-harness";
import { ResendInviteButton } from "../students/pending-invite-callout";
import {
	ClassRosterTab,
	RosterMilestoneTwoCell,
	RosterTargetBandCell,
	RosterTuitionCell,
} from "./class-roster-tab";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function debt(partial: Partial<RosterDebt>): RosterDebt {
	return { outstanding: 0, invoiceCount: 1, status: "unpaid", ...partial };
}

describe("RosterTuitionCell (#322)", () => {
	it("học viên được mời giữ nguyên ô —", () => {
		const html = renderToStaticMarkup(<RosterTuitionCell isInvited />);
		expect(html).toContain("—");
		expect(html).not.toContain("Chưa lập phiếu");
	});

	// Ưu tiên invited cao hơn dữ liệu nợ: enrollment được mời chưa bao giờ có
	// hóa đơn của lớp, nên dù map có entry (stale) vẫn phải render "—".
	it("invited with a stale debt entry still renders —", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited
				debt={debt({ status: "overdue", outstanding: 800000 })}
			/>,
		);
		expect(html).toContain("—");
		expect(html).not.toContain("Quá hạn");
		expect(html).not.toContain("800.000đ");
	});

	it("đang học chưa có hóa đơn renders badge Chưa lập phiếu", () => {
		const html = renderToStaticMarkup(<RosterTuitionCell isInvited={false} />);
		expect(html).toContain("Chưa lập phiếu");
	});

	it("paid renders Đã thu, không còn số tiền", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited={false}
				debt={debt({ status: "paid", outstanding: 0, invoiceCount: 2 })}
			/>,
		);
		expect(html).toContain("Đã thu");
		expect(html).not.toContain("400.000đ");
	});

	it("unpaid renders Chưa thu + 'còn' số tiền còn nợ (#340)", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited={false}
				debt={debt({ status: "unpaid", outstanding: 400000 })}
			/>,
		);
		expect(html).toContain("Chưa thu");
		expect(html).toContain("còn 400.000đ");
		expect(html).not.toContain("Quá hạn");
	});

	// #340 — ledger partial payment: roster shows the remaining, not the raw
	// invoice amount (user example: 2tr paid of 10tr → còn 8.000.000đ).
	it("partial debt renders remaining outstanding, not the raw amount", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited={false}
				debt={debt({ status: "unpaid", outstanding: 8000000 })}
			/>,
		);
		expect(html).toContain("Chưa thu");
		expect(html).toContain("còn 8.000.000đ");
	});

	// Overpay clamp (outstanding ≤ 0 while ledger awaits reconciliation):
	// badge only — "còn 0đ" would be a false signal.
	it("clamped outstanding renders badge only, no 'còn 0đ'", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited={false}
				debt={debt({ status: "unpaid", outstanding: 0 })}
			/>,
		);
		expect(html).toContain("Chưa thu");
		expect(html).not.toContain("còn 0đ");
		expect(html).not.toContain("0đ</span>");
	});

	it("overdue renders Quá hạn + 'còn' số tiền đỏ", () => {
		const html = renderToStaticMarkup(
			<RosterTuitionCell
				isInvited={false}
				debt={debt({ status: "overdue", outstanding: 800000 })}
			/>,
		);
		expect(html).toContain("Quá hạn");
		expect(html).toContain("còn 800.000đ");
		expect(html).toContain("text-danger");
	});
});

describe("RosterTargetBandCell (#625)", () => {
	it("học viên có mục tiêu hợp lệ hiển thị Band {band}", () => {
		const html = renderToStaticMarkup(
			<RosterTargetBandCell targetBand="6.5" />,
		);
		expect(html).toContain("Band 6.5");
		expect(html).not.toContain("—");
	});

	it("học viên chưa đặt mục tiêu (sentinel '—') hiển thị '—' trần, không hiện 'Band —'", () => {
		const html = renderToStaticMarkup(<RosterTargetBandCell targetBand="—" />);
		expect(html).toContain("—");
		expect(html).not.toContain("Band —");
		expect(html).not.toContain("Band");
	});

	it("học viên có targetBand rỗng hiển thị '—' trần", () => {
		const html = renderToStaticMarkup(<RosterTargetBandCell targetBand="" />);
		expect(html).toContain("—");
		expect(html).not.toContain("Band");
	});

	it("học viên có targetBand null hoặc undefined hiển thị '—' trần", () => {
		const htmlNull = renderToStaticMarkup(
			<RosterTargetBandCell targetBand={null} />,
		);
		expect(htmlNull).toContain("—");
		expect(htmlNull).not.toContain("Band");

		const htmlUndef = renderToStaticMarkup(
			<RosterTargetBandCell targetBand={undefined} />,
		);
		expect(htmlUndef).toContain("—");
		expect(htmlUndef).not.toContain("Band");
	});
});

describe("ClassRosterTab paused gating & confirm async (#694)", () => {
	function renderRoster(opts: {
		paused?: boolean;
		run?: ReturnType<typeof vi.fn>;
		alsoActiveClass?: boolean;
		alsoActiveStatus?: "active" | "invited";
	}) {
		const snapshot = snapshotFixture({
			classes: [
				classRow({
					id: "cl-p",
					name: "Lớp Tạm Dừng",
					status: opts.paused ? "paused" : "active",
				}),
				classRow({
					id: "cl-active",
					name: "Lớp Hoạt Động",
					status: "active",
				}),
			],
			students: [
				studentRow({
					id: "st-invited",
					name: "Học viên Được Mời",
					email: "inv@test.local",
					portalLinked: false,
				}),
				studentRow({
					id: "st-active-only-paused",
					name: "Học viên Chờ Cổng",
					email: "only@test.local",
					portalLinked: false,
				}),
				studentRow({
					id: "st-multi",
					name: "Học viên Nhiều Lớp",
					email: "multi@test.local",
					portalLinked: false,
				}),
			],
			enrollments: [
				enrollmentRow({
					id: "en-inv",
					classId: "cl-p",
					studentId: "st-invited",
					status: "invited",
				}),
				enrollmentRow({
					id: "en-only",
					classId: "cl-p",
					studentId: "st-active-only-paused",
					status: "active",
				}),
				enrollmentRow({
					id: "en-multi-p",
					classId: "cl-p",
					studentId: "st-multi",
					status: "active",
				}),
				...(opts.alsoActiveClass
					? [
							enrollmentRow({
								id: "en-multi-a",
								classId: "cl-active",
								studentId: "st-multi",
								status: opts.alsoActiveStatus ?? "active",
							}),
						]
					: []),
			],
		});
		const data = mapKernelSnapshot(snapshot);
		const cls = data.classes.find((c) => c.id === "cl-p");
		if (!cls) throw new Error("expected cl-p class in snapshot");
		const studentById = (id: string) => data.students.find((s) => s.id === id);
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const run = (opts.run ??
			vi
				.fn()
				.mockResolvedValue({ kind: "refreshed" })) as unknown as Parameters<
			typeof ClassRosterTab
		>[0]["run"];
		render(
			<QueryClientProvider client={qc}>
				<ClassRosterTab
					cls={cls}
					data={data}
					studentById={studentById}
					rosterDebt={new Map()}
					hasMidterm={false}
					run={run}
					busy={false}
				/>
			</QueryClientProvider>,
		);
		return { run };
	}

	it("disables Kích hoạt and paused-only ResendInviteButton while keeping Hủy lời mời enabled, and allows resend if student has another active class", () => {
		renderRoster({ paused: true, alsoActiveClass: true });

		const invitedRow = screen
			.getByText("Học viên Được Mời")
			.closest("tr") as HTMLElement;
		expect(
			(
				within(invitedRow).getByRole("button", {
					name: "Kích hoạt",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(
				within(invitedRow).getByRole("button", {
					name: /Gửi lại lời mời/,
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(
				within(invitedRow).getByRole("button", {
					name: "Hủy lời mời",
				}) as HTMLButtonElement
			).disabled,
		).toBe(false);

		const pausedOnlyRow = screen
			.getByText("Học viên Chờ Cổng")
			.closest("tr") as HTMLElement;
		expect(
			(
				within(pausedOnlyRow).getByRole("button", {
					name: /Gửi lại lời mời/,
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);

		const multiRow = screen
			.getByText("Học viên Nhiều Lớp")
			.closest("tr") as HTMLElement;
		expect(
			(
				within(multiRow).getByRole("button", {
					name: /Gửi lại lời mời/,
				}) as HTMLButtonElement
			).disabled,
		).toBe(false);
	});

	it("keeps confirmation modal open until await run(...) settles", async () => {
		const deferred = Promise.withResolvers<{ kind: "refreshed" }>();
		const runMock = vi.fn().mockReturnValue(deferred.promise);
		renderRoster({ paused: true, run: runMock });

		const invitedRow = screen
			.getByText("Học viên Được Mời")
			.closest("tr") as HTMLElement;
		fireEvent.click(
			within(invitedRow).getByRole("button", { name: "Hủy lời mời" }),
		);
		const dialog = screen.getByRole("dialog", {
			name: "Hủy lời mời tham gia lớp?",
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Hủy lời mời" }),
		);

		expect(runMock).toHaveBeenCalledTimes(1);
		expect(
			screen.getByRole("dialog", { name: "Hủy lời mời tham gia lớp?" }),
		).toBeTruthy();

		deferred.resolve({ kind: "refreshed" });
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Hủy lời mời tham gia lớp?" }),
			).toBeNull(),
		);
	});

	it("M1: keeps ResendInviteButton disabled when another active class enrollment is still invited", () => {
		renderRoster({
			paused: true,
			alsoActiveClass: true,
			alsoActiveStatus: "invited",
		});

		const multiRow = screen
			.getByText("Học viên Nhiều Lớp")
			.closest("tr") as HTMLElement;
		expect(
			(
				within(multiRow).getByRole("button", {
					name: /Gửi lại lời mời/,
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it("ResendInviteButton surfaces CLASS_PAUSED 409 Vietnamese message and invalidates caches", async () => {
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValue(
					new Response(
						JSON.stringify({ error: "paused", code: "CLASS_PAUSED" }),
						{ status: 409, headers: { "content-type": "application/json" } },
					),
				),
		);
		const qc = new QueryClient({
			defaultOptions: { mutations: { retry: false } },
		});
		const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
		render(
			<QueryClientProvider client={qc}>
				<ResendInviteButton
					target={{
						kind: "student",
						studentId: "st-invited",
						enrollmentId: "en-inv",
						recipientLabel: "inv@test.local",
					}}
				/>
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: /Gửi lại lời mời/ }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Lớp đang tạm dừng — không thể gửi lại lời mời.",
			),
		);
		const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
		expect(keys).toContainEqual(["students", "invitations"]);
		expect(keys).toContainEqual(["kernel"]);
	});
});

describe("ClassRosterTab soft removal of active students", () => {
	function setupActiveRoster(
		opts: {
			viewerRole?: "teacher" | "owner" | "admin" | "class_teacher" | "ta";
			omitViewer?: boolean;
			paused?: boolean;
			debtMap?: Map<string, RosterDebt>;
			withPriorRemoved?: boolean;
			run?: ReturnType<typeof vi.fn>;
		} = {},
	) {
		const snapshot = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS 6.5 Alpha",
					status: opts.paused ? "paused" : "active",
				}),
			],
			students: [
				studentRow({
					id: "st-1",
					name: "Nguyễn An",
					email: "an@test.local",
					portalLinked: true,
				}),
				studentRow({
					id: "st-inv",
					name: "Trần Bình",
					email: "binh@test.local",
					portalLinked: false,
				}),
			],
			enrollments: [
				...(opts.withPriorRemoved
					? [
							enrollmentRow({
								id: "en-old-removed",
								classId: "cl-1",
								studentId: "st-1",
								status: "removed",
							}),
						]
					: []),
				enrollmentRow({
					id: "en-active-1",
					classId: "cl-1",
					studentId: "st-1",
					status: "active",
				}),
				enrollmentRow({
					id: "en-inv-1",
					classId: "cl-1",
					studentId: "st-inv",
					status: "invited",
				}),
			],
		});
		if (!opts.omitViewer) {
			snapshot.viewer = {
				role: opts.viewerRole ?? "teacher",
				canAccessFinance: (opts.viewerRole ?? "teacher") !== "ta",
			};
		}
		const data = mapKernelSnapshot(snapshot);
		const cls = data.classes.find((c) => c.id === "cl-1");
		if (!cls) throw new Error("expected cl-1");
		const studentById = (id: string) => data.students.find((s) => s.id === id);
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const run = (opts.run ??
			vi
				.fn()
				.mockResolvedValue({ kind: "refreshed" })) as unknown as Parameters<
			typeof ClassRosterTab
		>[0]["run"];
		render(
			<QueryClientProvider client={qc}>
				<ClassRosterTab
					cls={cls}
					data={data}
					studentById={studentById}
					rosterDebt={opts.debtMap ?? new Map()}
					hasMidterm={false}
					run={run}
					busy={false}
				/>
			</QueryClientProvider>,
		);
		return { run };
	}

	it("renders 'Xóa khỏi lớp' for allowed roles (and omitted viewer) even when paused, and hides removal buttons for ta and class_teacher", () => {
		setupActiveRoster({ viewerRole: "teacher", paused: true });
		const activeRow = screen
			.getByText("Nguyễn An")
			.closest("tr") as HTMLElement;
		const removeBtn = within(activeRow).getByRole("button", {
			name: "Xóa khỏi lớp",
		}) as HTMLButtonElement;
		expect(removeBtn.disabled).toBe(false);

		cleanup();
		setupActiveRoster({ omitViewer: true });
		expect(screen.getByRole("button", { name: "Xóa khỏi lớp" })).toBeTruthy();

		for (const viewerRole of ["ta", "class_teacher"] as const) {
			cleanup();
			setupActiveRoster({ viewerRole });
			expect(screen.queryByRole("button", { name: "Xóa khỏi lớp" })).toBeNull();
			expect(screen.queryByRole("button", { name: "Hủy lời mời" })).toBeNull();
		}
	});

	it("stops click and Enter/Space propagation on 'Xóa khỏi lớp' and opens modal with debt warning when outstanding > 0", async () => {
		const runMock = vi.fn().mockResolvedValue({ kind: "refreshed" });
		setupActiveRoster({
			withPriorRemoved: true,
			run: runMock,
			debtMap: new Map([
				[
					"st-1",
					{ status: "overdue", outstanding: 1_500_000, invoiceCount: 1 },
				],
			]),
		});

		const removeBtn = screen.getByRole("button", { name: "Xóa khỏi lớp" });
		fireEvent.keyDown(removeBtn, { key: "Enter" });
		fireEvent.keyDown(removeBtn, { key: " " });
		fireEvent.click(removeBtn);

		const dialog = screen.getByRole("dialog", {
			name: "Xóa học viên khỏi lớp?",
		});
		expect(within(dialog).getByText(/Nguyễn An/)).toBeTruthy();
		expect(within(dialog).getByText(/IELTS 6\.5 Alpha/)).toBeTruthy();
		expect(within(dialog).getByText(/1\.500\.000đ/)).toBeTruthy();
		expect(within(dialog).getByText(/Sổ công nợ/)).toBeTruthy();

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xóa khỏi lớp" }),
		);
		await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1));
		expect(runMock).toHaveBeenCalledWith(
			"en-active-1",
			{ type: "delete-enrollment", enrollmentId: "en-active-1" },
			"Đã xóa học viên khỏi lớp.",
		);
	});

	it("omits debt warning callout when invoice is paid or absent", () => {
		setupActiveRoster({
			debtMap: new Map([
				["st-1", { status: "paid", outstanding: 0, invoiceCount: 1 }],
			]),
		});
		fireEvent.click(screen.getByRole("button", { name: "Xóa khỏi lớp" }));
		const dialog = screen.getByRole("dialog", {
			name: "Xóa học viên khỏi lớp?",
		});
		expect(within(dialog).queryByText(/còn học phí chưa thu/)).toBeNull();
	});
});

describe("ClassRosterTab target band visibility by class type", () => {
	function renderTypedRoster(type: "ielts" | "communication") {
		const snapshot = snapshotFixture({
			classes: [
				classRow({
					id: "cl-typed",
					name: type === "ielts" ? "IELTS 7.0" : "Giao tiếp A1",
					type,
					level: type === "ielts" ? "Band 7.0" : "",
					skills: type === "ielts" ? ["Writing"] : [],
				}),
			],
			students: [
				studentRow({
					id: "st-1",
					name: "Nguyễn An",
				}),
			],
			enrollments: [
				enrollmentRow({
					id: "en-1",
					classId: "cl-typed",
					studentId: "st-1",
					status: "active",
				}),
			],
		});
		const data = mapKernelSnapshot(snapshot);
		if (data.students[0]) {
			data.students[0].targetBand = "6.5";
		}
		const cls = data.classes[0];
		if (!cls) throw new Error("expected cl-typed");
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<ClassRosterTab
					cls={cls}
					data={data}
					studentById={(id) => data.students.find((s) => s.id === id)}
					rosterDebt={new Map()}
					hasMidterm={false}
					run={vi.fn() as never}
					busy={false}
				/>
			</QueryClientProvider>,
		);
	}

	it("omits Band mục tiêu column and cell for communication classes", () => {
		renderTypedRoster("communication");
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent);
		expect(headers).toEqual(["Học viên", "Đăng ký", "Học phí", "Thao tác"]);
		expect(screen.queryByText("Band 6.5")).toBeNull();
	});

	it("keeps all 5 columns including Band mục tiêu for IELTS classes", () => {
		renderTypedRoster("ielts");
		const headers = screen
			.getAllByRole("columnheader")
			.map((h) => h.textContent);
		expect(headers).toEqual([
			"Học viên",
			"Đăng ký",
			"Band mục tiêu",
			"Học phí",
			"Thao tác",
		]);
		expect(screen.getByText("Band 6.5")).toBeTruthy();
	});
});

describe("ClassRosterTab stage two lock", () => {
	function renderRoster(opts: {
		milestoneTwo: { feeLocked: boolean; unlockedByTeacher: boolean };
		role?: string;
		hasMidterm?: boolean;
	}) {
		const base = snapshotFixture({
			classes: [classRow({ id: "cl-1" })],
			students: [studentRow({ id: "st-1", name: "Minh Anh" })],
			enrollments: [
				enrollmentRow({
					id: "en-1",
					classId: "cl-1",
					studentId: "st-1",
					milestoneTwo: opts.milestoneTwo,
				}),
			],
		});
		const data = mapKernelSnapshot({
			...base,
			viewer: { ...base.viewer, role: opts.role ?? "teacher" },
		} as typeof base);
		const cls = data.classes[0];
		if (!cls) throw new Error("expected a class in snapshot");
		const run = vi.fn().mockResolvedValue({ kind: "refreshed" });
		render(
			<QueryClientProvider client={new QueryClient()}>
				<ClassRosterTab
					cls={cls}
					data={data}
					studentById={(id) => data.students.find((s) => s.id === id)}
					rosterDebt={new Map()}
					hasMidterm={opts.hasMidterm ?? true}
					run={run}
					busy={false}
				/>
			</QueryClientProvider>,
		);
		return run;
	}

	it.each(["teacher", "class_teacher"])(
		"lets a %s open it for a student who has not paid enough",
		(role) => {
			const run = renderRoster({
				role,
				milestoneTwo: { feeLocked: true, unlockedByTeacher: false },
			});
			expect(screen.getByText("Đang khóa")).toBeTruthy();
			fireEvent.click(
				screen.getByRole("button", { name: "Mở chặng 2 cho Minh Anh" }),
			);
			expect(run.mock.calls[0]?.[1]).toEqual({
				type: "set-milestone-two",
				classId: "cl-1",
				studentId: "st-1",
				unlocked: true,
			});
		},
	);

	it("lets the teacher lock it again", () => {
		const run = renderRoster({
			milestoneTwo: { feeLocked: true, unlockedByTeacher: true },
		});
		expect(screen.getByText("Giáo viên đã mở")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Khóa lại cho Minh Anh" }),
		);
		expect(run.mock.calls[0]?.[1]).toMatchObject({ unlocked: false });
	});

	it("keeps keyboard focus on the button while saving, and ignores a second press", () => {
		const onChange = vi.fn();
		const cell = (disabled: boolean) => (
			<RosterMilestoneTwoCell
				state={{ feeLocked: true, unlockedByTeacher: false }}
				studentName="Minh Anh"
				onChange={onChange}
				disabled={disabled}
			/>
		);
		const { rerender } = render(cell(false));
		const button = screen.getByRole("button", {
			name: "Mở chặng 2 cho Minh Anh",
		});
		button.focus();
		rerender(cell(true));
		expect(button.hasAttribute("disabled")).toBe(false);
		expect(button.getAttribute("aria-disabled")).toBe("true");
		expect(document.activeElement).toBe(button);
		fireEvent.click(button);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("shows an assistant the state without a button", () => {
		renderRoster({
			role: "ta",
			milestoneTwo: { feeLocked: true, unlockedByTeacher: false },
		});
		expect(screen.getByText("Đang khóa")).toBeTruthy();
		expect(screen.queryByRole("button", { name: /chặng 2/ })).toBeNull();
	});

	it.each([
		["nobody is held back by the fee", { feeLocked: false }, true],
		["the class has no midterm", { feeLocked: true }, false],
	])("has no column when %s", (_label, state, hasMidterm) => {
		renderRoster({
			milestoneTwo: { unlockedByTeacher: false, ...state },
			hasMidterm,
		});
		expect(screen.queryByText("Chặng 2")).toBeNull();
	});
});
