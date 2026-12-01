// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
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
import { resetRouterState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route as StudentsRouteDef } from "./index";

const StudentsRoute =
	(
		StudentsRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(StudentsRouteDef as unknown as { component: React.ComponentType }).component;

function startServer() {
	return startKernelServer(
		snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS Writing" })],
			students: [
				studentRow({ id: "st-1", name: "Học viên Một" }),
				studentRow({ id: "st-2", name: "Học viên Hai" }),
			],
			enrollments: [enrollmentRow({ classId: "cl-1", studentId: "st-1" })],
		}),
	);
}

beforeEach(resetRouterState);

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("students list", () => {
	it("lists every student from the kernel snapshot without org tabs", async () => {
		startServer();
		renderWithKernel(<StudentsRoute />);
		expect(await screen.findByText("Học viên Một")).toBeTruthy();
		expect(screen.getByText("Học viên Hai")).toBeTruthy();
		expect(screen.queryByRole("tab")).toBeNull();
	});

	it("supports manual student creation (Thêm học viên) without Mời học viên or Lời mời đang chờ UI (#716)", async () => {
		const server = startServer();
		renderWithKernel(<StudentsRoute />);
		await screen.findByText("Học viên Một");
		expect(screen.queryByRole("button", { name: /Mời học viên/ })).toBeNull();
		expect(screen.queryByRole("tab", { name: /Lời mời đang chờ/ })).toBeNull();
		expect(screen.getByRole("button", { name: "Thêm học viên" })).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Thêm học viên" }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Họ tên học viên/), {
			target: { value: "Nguyễn Văn Mới" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));

		await waitFor(() =>
			expect(server.writes.filter((w) => w.method !== "GET")).toEqual([
				{
					method: "POST",
					path: "/api/students",
					body: {
						name: "Nguyễn Văn Mới",
						phone: "",
						email: "",
						parentName: "",
						parentPhone: "",
						activateNow: true,
					},
				},
			]),
		);
	});
});

describe("students list header and filters", () => {
	it("counts students and those needing attention from live data (#716)", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				students: [
					studentRow({ id: "st-1", name: "Học viên Một" }),
					studentRow({ id: "st-2", name: "Học viên Hai" }),
					studentRow({ id: "st-3", name: "Học viên Ba" }),
				],
				invoices: [invoiceRow({ id: "inv-1", studentId: "st-2" })],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		expect(await screen.findByText("3 học viên")).toBeTruthy();
		expect(screen.getByText("1 cần chú ý (1 nợ học phí)")).toBeTruthy();
		expect(screen.queryByText(/sắp hết gói/)).toBeNull();
	});

	it("does not warn about tuition debt when outstanding is 0 (#962)", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				students: [
					studentRow({ id: "st-1", name: "Học viên Một" }),
					studentRow({ id: "st-2", name: "Học viên Hai" }),
				],
				invoices: [
					invoiceRow({
						id: "inv-paid",
						studentId: "st-1",
						amount: 400000,
						paidAmount: 400000,
						status: "paid",
					}),
					invoiceRow({
						id: "inv-settled",
						studentId: "st-2",
						amount: 200000,
						paidAmount: 200000,
						status: "unpaid",
					}),
				],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		expect(
			await screen.findByText("Không có học viên nợ học phí hoặc sắp hết gói"),
		).toBeTruthy();
	});

	it("labels low remaining packages without calling them tuition debt (#962)", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				students: [studentRow({ id: "st-1", name: "Học viên Một" })],
				packages: [
					{
						id: "pkg-1",
						enrollmentId: null,
						classId: null,
						studentId: "st-1",
						total: 4,
						price: 0,
						mode: "Online",
						start: "",
						expiry: "",
						status: "active",
						createdAt: "2026-01-01T00:00:00.000Z",
					},
				],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		expect(await screen.findByText("1 cần chú ý (1 sắp hết gói)")).toBeTruthy();
		expect(screen.queryByText(/nợ học phí/)).toBeNull();
	});

	it("filters with Vietnamese chips", async () => {
		startServer();
		renderWithKernel(<StudentsRoute />);
		await screen.findByText("Học viên Một");
		expect(
			within(screen.getByRole("group"))
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual(["Tất cả", "Sắp hết buổi", "Nợ học phí", "Viết", "Nói"]);
	});

	it("filters by Nợ học phí and Sắp hết buổi chips using real invoice/package rules (#962)", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				students: [
					studentRow({ id: "st-debt", name: "Học viên Nợ" }),
					studentRow({ id: "st-overpaid", name: "Học viên Đủ Tiền" }),
					studentRow({ id: "st-ending", name: "Học viên Sắp Hết" }),
					studentRow({ id: "st-ok-pkg", name: "Học viên Đủ Buổi" }),
				],
				invoices: [
					invoiceRow({
						id: "inv-debt",
						studentId: "st-debt",
						amount: 500000,
						paidAmount: 200000,
						status: "unpaid",
					}),
					invoiceRow({
						id: "inv-overpaid",
						studentId: "st-overpaid",
						amount: 500000,
						paidAmount: 600000,
						status: "unpaid",
					}),
					invoiceRow({
						id: "inv-paid",
						studentId: "st-ending",
						amount: 500000,
						paidAmount: 0,
						status: "paid",
					}),
				],
				packages: [
					{
						id: "pkg-ending",
						enrollmentId: null,
						classId: null,
						studentId: "st-ending",
						total: 4,
						price: 0,
						mode: "Online",
						start: "",
						expiry: "",
						status: "active",
						createdAt: "2026-01-01T00:00:00.000Z",
					},
					{
						id: "pkg-ok",
						enrollmentId: null,
						classId: null,
						studentId: "st-ok-pkg",
						total: 8,
						price: 0,
						mode: "Online",
						start: "",
						expiry: "",
						status: "active",
						createdAt: "2026-01-01T00:00:00.000Z",
					},
				],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		await screen.findByText("Học viên Nợ");

		fireEvent.click(screen.getByRole("button", { name: "Nợ học phí" }));
		expect(screen.getByText("Học viên Nợ")).toBeTruthy();
		expect(screen.queryByText("Học viên Đủ Tiền")).toBeNull();
		expect(screen.queryByText("Học viên Sắp Hết")).toBeNull();
		expect(screen.queryByText("Học viên Đủ Buổi")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "Sắp hết buổi" }));
		expect(screen.getByText("Học viên Sắp Hết")).toBeTruthy();
		expect(screen.queryByText("Học viên Nợ")).toBeNull();
		expect(screen.queryByText("Học viên Đủ Buổi")).toBeNull();
	});

	it("#716: hides org invite badges/buttons when student has email and portalLinked=false, while keeping Chưa liên kết Portal for empty email", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				students: [
					studentRow({
						id: "st-pending",
						name: "Lê Chờ Xác Nhận",
						email: "pending@example.com",
						portalLinked: false,
					}),
					studentRow({
						id: "st-no-email",
						name: "Trần Chưa Email",
						email: "",
						portalLinked: false,
					}),
					studentRow({
						id: "st-joined",
						name: "Phạm Đã Vào",
						email: "joined@example.com",
						portalLinked: true,
					}),
				],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		await screen.findByText("Lê Chờ Xác Nhận");
		expect(screen.getByText("Trần Chưa Email")).toBeTruthy();
		expect(screen.getByText("Phạm Đã Vào")).toBeTruthy();

		expect(screen.queryByRole("button", { name: /Mời học viên/ })).toBeNull();
		expect(screen.queryByRole("tab", { name: /Lời mời đang chờ/ })).toBeNull();
		expect(screen.queryByText("Chờ xác nhận")).toBeNull();
		expect(
			screen.queryByRole("button", { name: /Gửi lại lời mời/ }),
		).toBeNull();
		expect(screen.getAllByText("Chưa liên kết Portal")).toHaveLength(1);
	});

	it("hides paused classes from AddStudentModal class selector (#694)", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-a", name: "Lớp Đang Học", status: "active" }),
					classRow({ id: "cl-p", name: "Lớp Tạm Dừng", status: "paused" }),
				],
			}),
		);
		renderWithKernel(<StudentsRoute />);
		const addButtons = await screen.findAllByRole("button", {
			name: "Thêm học viên",
		});
		fireEvent.click(addButtons[0]);
		const dialog = screen.getByRole("dialog", { name: "Thêm học viên mới" });
		const options = within(dialog)
			.getAllByRole("option")
			.map((o) => o.textContent);
		expect(options).toContain("Lớp Đang Học");
		expect(options).not.toContain("Lớp Tạm Dừng");
	});
});
