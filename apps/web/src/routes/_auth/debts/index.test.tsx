// @vitest-environment jsdom

import {
	act,
	cleanup,
	fireEvent,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	invoiceRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

// Vitest hoists vi.mock above top-level imports, so the factory must load router-mock dynamically.
vi.mock("@tanstack/react-router", async () => {
	const mod = await import("@/test/router-mock");
	return mod.routerMock();
});
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	info: vi.fn(),
	error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const sendDebtRemindersMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/repos/payments", async () => {
	const mod = await import("@/lib/repos/payments");
	return {
		...mod,
		sendDebtReminders: sendDebtRemindersMock,
	};
});

import { Route as DebtsRouteDef } from "./index";

const DebtsRoute =
	(
		DebtsRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(DebtsRouteDef as unknown as { component: React.ComponentType }).component;

const Debts = DebtsRoute;

const TODAY_DATE = new Date("2026-10-26T03:00:00.000Z"); // 2026-10-26 10:00 VN

function startDebtsServer(handler?: Parameters<typeof startKernelServer>[1]) {
	return startKernelServer(
		snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS 6.5A" }),
				classRow({ id: "cl-2", name: "IELTS 5.0B" }),
			],
			students: [
				studentRow({
					id: "st-1",
					name: "Nguyễn Minh Anh",
					phone: "0901112222",
					email: "minhanh@example.com",
				}),
				studentRow({
					id: "st-2",
					name: "Trần Hoàng Nam",
					phone: "0903334444",
					email: "hoangnam@example.com",
				}),
				studentRow({
					id: "st-3",
					name: "Lê Thu Hà",
					phone: "0905556666",
					email: "thuha@example.com",
				}),
				studentRow({
					id: "st-4",
					name: "Đặng Quốc Bảo",
					phone: "0907778888",
					email: "quocbao@example.com",
				}),
			],
			enrollments: [
				enrollmentRow({
					id: "en-1",
					classId: "cl-1",
					studentId: "st-1",
					status: "active",
				}),
				enrollmentRow({
					id: "en-2",
					classId: "cl-2",
					studentId: "st-2",
					status: "active",
				}),
				enrollmentRow({
					id: "en-3",
					classId: "cl-1",
					studentId: "st-3",
					status: "active",
				}),
				enrollmentRow({
					id: "en-4",
					classId: "cl-2",
					studentId: "st-4",
					status: "active",
				}),
			],
			invoices: [
				invoiceRow({
					id: "inv-1",
					studentId: "st-1",
					enrollmentId: "en-1",
					amount: 4_500_000,
					paidAmount: 2_000_000,
					status: "pending",
					due: "2026-10-20", // overdue
				}),
				invoiceRow({
					id: "inv-2",
					studentId: "st-2",
					enrollmentId: "en-2",
					amount: 3_800_000,
					paidAmount: 0,
					status: "pending",
					due: "2026-10-29", // due_soon (<= 7d)
				}),
				invoiceRow({
					id: "inv-3",
					studentId: "st-3",
					enrollmentId: "en-3",
					amount: 4_500_000,
					paidAmount: 4_500_000,
					status: "paid",
					due: "2026-10-15", // clear
				}),
				invoiceRow({
					id: "inv-4",
					studentId: "st-4",
					enrollmentId: "en-4",
					amount: 2_200_000,
					paidAmount: 0,
					status: "pending",
					due: "2026-11-15", // due (> 7d)
				}),
			],
		}),
		handler,
	);
}

function kpi(label: string): HTMLElement {
	const kpis = screen.getByTestId("debt-kpis");
	return within(kpis).getByText(label).parentElement as HTMLElement;
}

beforeEach(() => {
	resetRouterState();
	vi.setSystemTime(TODAY_DATE);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("DebtsRoute (/debts — TOS-15 #449)", () => {
	it("render đủ 3 thẻ KPI và bảng học viên kèm 4 badge trạng thái công nợ", async () => {
		startDebtsServer();
		renderWithKernel(<Debts />);

		await screen.findByText("Tổng phải thu kỳ này");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("15.000.000đ");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("4 học viên");

		expect(kpi("Tổng đã thu").textContent).toContain("6.500.000đ");
		expect(kpi("Tổng đã thu").textContent).toContain("1 học viên");

		expect(kpi("Tổng còn nợ quá hạn").textContent).toContain("2.500.000đ");
		expect(kpi("Tổng còn nợ quá hạn").textContent).toContain("1 học viên");
		expect(
			within(screen.getByTestId("debt-kpis")).getByText("Tổng còn nợ quá hạn")
				.previousElementSibling?.className,
		).toContain("text-destructive");

		const table = screen.getByTestId("debt-ledger-table");
		const rows = within(table).getAllByRole("row").slice(1);
		expect(rows).toHaveLength(4);

		expect(rows[0]?.textContent).toContain("Nguyễn Minh Anh");
		expect(rows[0]?.textContent).toContain("IELTS 6.5A");
		expect(rows[0]?.textContent).toContain("4.500.000đ");
		expect(rows[0]?.textContent).toContain("2.000.000đ");
		expect(rows[0]?.textContent).toContain("2.500.000đ");
		expect(rows[0]?.textContent).toContain("20/10");
		expect(rows[0]?.textContent).toContain("Quá hạn");

		expect(rows[1]?.textContent).toContain("Trần Hoàng Nam");
		expect(rows[1]?.textContent).toContain("Sắp đến hạn");

		expect(rows[2]?.textContent).toContain("Lê Thu Hà");
		expect(rows[2]?.textContent).toContain("Đã thu đủ");

		expect(rows[3]?.textContent).toContain("Đặng Quốc Bảo");
		expect(rows[3]?.textContent).toContain("Còn nợ");
	});

	it("bấm chip trạng thái gọi navigate với search.status và replace: true", async () => {
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		const chipGroup = screen.getByRole("group", {
			name: "Lọc trạng thái công nợ",
		});
		fireEvent.click(within(chipGroup).getByRole("button", { name: "Quá hạn" }));

		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/debts",
			search: { status: "overdue" },
			replace: true,
		});
	});

	it("vào /debts?status=clear hiển thị chip Đã thu đủ active, lọc còn 1 dòng nhưng giữ nguyên 3 thẻ KPI (D5)", async () => {
		routerState.search = { status: "clear" };
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		const chipGroup = screen.getByRole("group", {
			name: "Lọc trạng thái công nợ",
		});
		const clearChip = within(chipGroup).getByRole("button", {
			name: "Đã thu đủ",
		});
		expect(clearChip.getAttribute("aria-pressed")).toBe("true");

		const table = screen.getByTestId("debt-ledger-table");
		const rows = within(table).getAllByRole("row").slice(1);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.textContent).toContain("Lê Thu Hà");

		// KPI không về 0 khi chọn Đã thu đủ (D5)
		expect(kpi("Tổng còn nợ quá hạn").textContent).toContain("2.500.000đ");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("15.000.000đ");

		// Bấm Xóa bộ lọc trả URL về sạch
		fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc" }));
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/debts",
			search: {},
			replace: true,
		});
	});

	it("gõ tìm kiếm debounce 300ms mới đẩy q lên URL 1 lần và lọc theo tên không dấu", async () => {
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		vi.useFakeTimers();
		vi.setSystemTime(TODAY_DATE);

		const searchInput = screen.getByRole("textbox", {
			name: "Tìm học viên hoặc số điện thoại",
		});
		fireEvent.change(searchInput, { target: { value: "tran" } });
		fireEvent.change(searchInput, { target: { value: "tran hoang" } });

		// Chưa đủ 300ms → chưa gọi navigate
		act(() => {
			vi.advanceTimersByTime(250);
		});
		expect(routerState.navigate).not.toHaveBeenCalled();

		// Bảng và KPI đã lọc ngay theo query local không dấu
		const table = screen.getByTestId("debt-ledger-table");
		const rows = within(table).getAllByRole("row").slice(1);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.textContent).toContain("Trần Hoàng Nam");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("3.800.000đ");

		// Đủ 300ms → navigate đúng 1 lần với search.q
		act(() => {
			vi.advanceTimersByTime(60);
		});
		expect(routerState.navigate).toHaveBeenCalledTimes(1);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/debts",
			search: { q: "tran hoang" },
			replace: true,
		});
	});

	it("đổi select Lớp cập nhật URL ?lop= và khi vào /debts?lop=cl-1 thì KPI tính riêng cho lớp đó", async () => {
		routerState.search = { lop: "cl-1" };
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		// Lớp cl-1 chỉ có Nguyễn Minh Anh (4.5M) và Lê Thu Hà (4.5M) = 9.000.000đ
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("9.000.000đ");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain("2 học viên");

		const classSelect = screen.getByRole("combobox", {
			name: "Lọc theo lớp",
		});
		fireEvent.change(classSelect, { target: { value: "cl-2" } });
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/debts",
			search: { lop: "cl-2" },
			replace: true,
		});
	});

	it("click dòng học viên điều hướng sang /students/$studentId và nút + Tạo khoản thu mở AddInvoiceModal", async () => {
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		const table = screen.getByTestId("debt-ledger-table");
		const firstRow = within(table).getAllByRole("row")[1];
		if (!firstRow) throw new Error("missing first row");
		fireEvent.click(firstRow);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/students/$studentId",
			params: { studentId: "st-1" },
		});

		fireEvent.click(screen.getByTestId("create-invoice"));
		expect(
			await screen.findByRole("heading", { name: "Tạo hóa đơn" }),
		).toBeTruthy();
	});

	it("hiển thị empty state khi chưa có hóa đơn nào và khi bộ lọc không khớp", async () => {
		startKernelServer(snapshotFixture());
		const view = renderWithKernel(<Debts />);
		expect(await screen.findByTestId("debts-empty")).toBeTruthy();
		expect(screen.getByText("Chưa có khoản thu nào")).toBeTruthy();
		view.unmount();

		routerState.search = { q: "khong-ton-tai" };
		startDebtsServer();
		renderWithKernel(<Debts />);
		expect(await screen.findByTestId("debts-filtered-empty")).toBeTruthy();
		expect(screen.getByText("Không có học viên khớp bộ lọc")).toBeTruthy();
	});

	it("chặn thành viên có viewer.canAccessFinance = false: điều hướng về /dashboard kèm toast và không render bảng công nợ (TOS-17 #451)", async () => {
		toast.error.mockClear();
		startKernelServer(
			snapshotFixture({
				viewer: { role: "ta", canAccessFinance: false },
			}),
		);
		renderWithKernel(<Debts />);
		await vi.waitFor(() => {
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/dashboard",
				replace: true,
			});
		});
		expect(toast.error).toHaveBeenCalledWith(
			"Bạn không có quyền xem Sổ công nợ",
			expect.objectContaining({ id: "finance-forbidden" }),
		);
		expect(screen.queryByTestId("debt-ledger-table")).toBeNull();
		expect(screen.queryByTestId("debts-empty")).toBeNull();
	});

	it("bấm nút (eye) mở ngăn dòng thời gian mà không kích hoạt điều hướng dòng sang /students/$studentId (TOS-18 #452)", async () => {
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		const eyeBtn = screen.getByRole("button", {
			name: "Xem dòng thời gian lịch sử hóa đơn & giao dịch của Nguyễn Minh Anh",
		});
		eyeBtn.focus();
		fireEvent.click(eyeBtn);

		expect(routerState.navigate).not.toHaveBeenCalled();
		expect(
			await screen.findByRole("heading", {
				name: /Lịch sử hóa đơn & giao dịch — Nguyễn Minh Anh/,
			}),
		).toBeTruthy();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(
			screen.queryByRole("heading", {
				name: /Lịch sử hóa đơn & giao dịch — Nguyễn Minh Anh/,
			}),
		).toBeNull();
		expect(document.activeElement).toBe(eyeBtn);
	});

	it("dòng đã thu đủ có checkbox disabled; tích chọn 2 học viên đang nợ bật nút 'Gửi nhắc học phí (2)' và xác nhận gửi nhắc phí kèm link sang /notifications (TOS-18 #452)", async () => {
		sendDebtRemindersMock.mockResolvedValueOnce({ queued: 2, skipped: 0 });
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		const remindBtn = screen.getByTestId(
			"send-debt-reminders",
		) as HTMLButtonElement;
		expect(remindBtn.disabled).toBe(true);
		expect(remindBtn.textContent).toContain("Gửi nhắc học phí (0)");

		const clearCheckbox = screen.getByRole("checkbox", {
			name: "Chọn học viên Lê Thu Hà",
		}) as HTMLInputElement;
		expect(clearCheckbox.disabled).toBe(true);
		const clearLabel = clearCheckbox.closest("label");
		expect(clearLabel).not.toBeNull();
		expect(clearLabel?.className).toContain("size-8");
		expect(clearLabel?.className).toContain("-m-2");

		const selectAllCheckbox = screen.getByRole("checkbox", {
			name: "Chọn tất cả học viên đang nợ hiển thị",
		}) as HTMLInputElement;
		const selectAllLabel = selectAllCheckbox.closest("label");
		expect(selectAllLabel).not.toBeNull();
		expect(selectAllLabel?.className).toContain("size-8");
		expect(selectAllLabel?.className).toContain("align-middle");
		expect(selectAllCheckbox.className).toContain("focus-visible:ring-[3px]");

		const cb1 = screen.getByRole("checkbox", {
			name: "Chọn học viên Nguyễn Minh Anh",
		}) as HTMLInputElement;
		const cb2 = screen.getByRole("checkbox", {
			name: "Chọn học viên Trần Hoàng Nam",
		}) as HTMLInputElement;
		expect(cb1.disabled).toBe(false);
		expect(cb2.disabled).toBe(false);
		expect(cb1.className).toContain("focus-visible:ring-[3px]");

		const cb1Label = cb1.closest("label");
		expect(cb1Label).not.toBeNull();
		expect(cb1Label?.className).toContain("size-8");

		fireEvent.click(cb1Label as HTMLElement);
		fireEvent.click(cb2);
		expect(routerState.navigate).not.toHaveBeenCalled();

		expect(remindBtn.disabled).toBe(false);
		expect(remindBtn.textContent).toContain("Gửi nhắc học phí (2)");

		fireEvent.click(remindBtn);
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain(
			"Gửi nhắc học phí cho 2 học viên (2 hóa đơn còn nợ)?",
		);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xác nhận gửi" }),
		);

		await vi.waitFor(() => {
			expect(sendDebtRemindersMock).toHaveBeenCalledWith({
				studentIds: ["st-1", "st-2"],
				classId: undefined,
			});
			expect(toast.success).toHaveBeenCalledWith(
				expect.stringContaining("Đã gửi nhắc học phí cho 2 hóa đơn"),
				expect.objectContaining({
					action: expect.objectContaining({
						label: "Xem nhật ký thông báo",
					}),
				}),
			);
		});

		// Bấm nút action trong toast sẽ điều hướng sang /notifications
		const toastOpts = toast.success.mock.calls[0]?.[1] as {
			action?: { onClick?: () => void };
		};
		toastOpts?.action?.onClick?.();
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/notifications",
		});
	});

	it("khi gọi lại trong cùng ngày (queued=0, skipped>0) hiển thị thông báo đã nhắc hôm nay", async () => {
		sendDebtRemindersMock.mockResolvedValueOnce({ queued: 0, skipped: 2 });
		startDebtsServer();
		renderWithKernel(<Debts />);
		await screen.findByText("Tổng phải thu kỳ này");

		fireEvent.click(
			screen.getByRole("checkbox", {
				name: "Chọn tất cả học viên đang nợ hiển thị",
			}),
		);

		const remindBtn = screen.getByTestId("send-debt-reminders");
		// Có 3 học viên đang nợ trong 4 dòng (st-1, st-2, st-4; st-3 đã thu đủ)
		expect(remindBtn.textContent).toContain("Gửi nhắc học phí (3)");

		fireEvent.click(remindBtn);
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xác nhận gửi" }),
		);

		await vi.waitFor(() => {
			expect(toast.info).toHaveBeenCalledWith(
				expect.stringContaining("đã được gửi nhắc học phí trong hôm nay"),
				expect.objectContaining({
					action: expect.objectContaining({
						label: "Xem nhật ký thông báo",
					}),
				}),
			);
		});
	});

	it("người đã sang nơi khác còn nợ: có dòng để mở hóa đơn và thu tiền, thu đủ thì mất dòng", async () => {
		const movedInvoice = invoiceRow({
			id: "inv-moved",
			studentId: "moved",
			enrollmentId: "",
			amount: 900_000,
			paidAmount: 0,
			status: "pending",
			due: "2026-10-20",
		});
		const server = startDebtsServer((req, srv) => {
			if (req.path !== "/api/invoices/inv-moved/payments") return undefined;
			srv.snapshot = {
				...srv.snapshot,
				invoices: srv.snapshot.invoices.map((row) =>
					row.id === "inv-moved"
						? { ...row, paidAmount: 900_000, status: "paid" }
						: row,
				),
			};
			return { status: 200, body: {} };
		});
		server.snapshot = {
			...server.snapshot,
			invoices: [...server.snapshot.invoices, movedInvoice],
			historyStudents: [{ id: "moved", name: "Học viên Cũ" }],
		};
		renderWithKernel(<Debts />);
		const name = await screen.findByText("Học viên Cũ");
		const row = name.closest("tr") as HTMLElement;
		expect(row.textContent).toContain("Không còn học ở đây");
		expect(row.textContent).toContain("900.000đ");
		expect(kpi("Tổng phải thu kỳ này").textContent).toContain(
			"4 học viên và 1 người không còn học ở đây",
		);

		// Không nhắc nợ được, kể cả khi chọn tất cả.
		expect(within(row).queryByRole("checkbox")).toBeNull();
		fireEvent.click(
			screen.getByRole("checkbox", { name: /Chọn tất cả học viên đang nợ/ }),
		);
		expect(screen.getByTestId("send-debt-reminders").textContent).toContain(
			"(3)",
		);

		expect(
			within(row)
				.getByRole("link", { name: "Mở hóa đơn của Học viên Cũ" })
				.getAttribute("href"),
		).toBe("/tuition/inv-moved");
		fireEvent.click(row);
		expect(routerState.navigate).toHaveBeenCalledTimes(1);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/tuition/$invoiceId",
			params: { invoiceId: "inv-moved" },
		});

		fireEvent.click(within(row).getByRole("button", { name: /Thu tiền cho/ }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Thu toàn bộ/ }),
		);
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu phiếu thu học phí" }),
		);
		await vi.waitFor(() =>
			expect(screen.queryByText("Học viên Cũ")).toBeNull(),
		);
		expect(kpi("Tổng phải thu kỳ này").textContent).toMatch(/4 học viên$/);
	});
});
