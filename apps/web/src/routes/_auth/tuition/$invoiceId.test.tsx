// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	renderHook,
	screen,
	waitFor,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClassGroup, Invoice, Student } from "@/lib/mock-data";

// Route hiện tại để useParams mock trả đúng param mỗi case.
let currentInvoiceId = "inv-abcdef12";
const navigateSpy = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => {
		const routeOptions =
			options && typeof options === "object"
				? (options as Record<string, unknown>)
				: {};
		return Object.assign(routeOptions, {
			useParams: () => ({ invoiceId: currentInvoiceId }),
			useSearch: () => ({}),
			component: routeOptions.component,
		});
	},
	notFound: () => {
		throw new Error("not-found");
	},
	useNavigate: () => navigateSpy,
	Link: (props: { to: string; children?: React.ReactNode }) => (
		<a href={props.to}>{props.children}</a>
	),
}));

vi.mock("@/lib/use-direct-kernel-action", () => ({
	useDirectKernelAction: () => ({
		run: vi.fn(),
		isPending: () => false,
		busy: false,
	}),
}));

const studentFixture = {
	id: "stu-1",
	name: "Nguyễn Văn A",
	avatar: "A",
} as unknown as Student;

const classFixture = {
	id: "cls-1",
	name: "IELTS Cơ bản",
} as unknown as ClassGroup;

// Static imports (vi.mock above is hoisted): loading the route inside a
// test body charged module transform time to the 5s test timeout, which
// timed out under a busy parallel run.
import { usePaidAmountWatch } from "@/components/modals/invoice-payment-modal";
import { Route as InvoiceDetailRouteDef } from "./$invoiceId";

const InvoiceDetailRoute =
	(
		InvoiceDetailRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(InvoiceDetailRouteDef as unknown as { component: React.ComponentType })
		.component;

function invoiceFixture(overrides?: Partial<Invoice>): Invoice {
	return {
		id: "inv-abcdef12",
		sid: "stu-1",
		eid: "enr-1",
		amount: 500000,
		paidAmount: 200000,
		status: "unpaid",
		date: "07/10",
		type: "Học phí",
		method: "CK",
		due: "2026-10-15",
		note: "Học phí tháng 10",
		createdAt: Date.parse("2026-10-07T02:12:00Z"),
		...overrides,
	};
}

let storeHistoryStudents: Student[] = [];
let storeInvoices: Invoice[] = [invoiceFixture()];
let storeViewer = { role: "teacher", canAccessFinance: true };

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: {
			students: [studentFixture],
			historyStudents: storeHistoryStudents,
			classes: [classFixture],
			enrollments: [
				{
					id: "enr-1",
					classId: "cls-1",
					studentId: "stu-1",
					status: "active",
					createdAt: "",
				},
			],
			invoices: storeInvoices,
			lessons: [],
			syllabi: [],
			viewer: storeViewer,
		},
		studentById: (id: string) =>
			[studentFixture, ...storeHistoryStudents].find(
				(student) => student.id === id,
			),
	}),
}));

type PaymentFixture = {
	payable: boolean;
	reason?: "NO_BANK_LINK" | "PAID";
	payToken: string;
	amount: number;
	amountDue: number;
	paidAmount: number;
	status: string;
	bank?: { brandName: string; accountNumber: string; holderName: string };
	memo?: string;
};

const PAYABLE_PAYMENT: PaymentFixture = {
	payable: true,
	payToken: "tok-detail-token12345",
	amount: 500000,
	amountDue: 300000,
	paidAmount: 200000,
	status: "unpaid",
	bank: {
		brandName: "MBBank",
		accountNumber: "0123456789",
		holderName: "NGUYEN VAN A",
	},
	memo: "TOSDETAIL1",
};

let paymentFixture: PaymentFixture = PAYABLE_PAYMENT;

const TRANSACTIONS = [
	{
		id: "tx-1",
		amount: 200000,
		content: "TOSDETAIL1 hoc phi",
		referenceCode: "FT200000",
		transactionDate: "2026-10-05 10:00:00",
		createdAt: "2026-10-05T10:00:00.000Z",
	},
];

let transactionsFixture = TRANSACTIONS;

function jsonOk(body: unknown) {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}

/** jsdom render + đợi payment/transactions query flush (fetch promise) rồi
 * trả innerHTML — renderToStaticMarkup không flush async nên panel đứng
 * "Đang tải…". Mọi fixture đều có nút copy (cả settled) làm mốc chờ. */
async function renderDetail(): Promise<string> {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<InvoiceDetailRoute />
		</QueryClientProvider>,
	);
	await screen.findByText("Sao chép link thanh toán");
	return document.body.innerHTML;
}

beforeEach(() => {
	storeInvoices = [invoiceFixture()];
	storeHistoryStudents = [];
	transactionsFixture = TRANSACTIONS;
	paymentFixture = PAYABLE_PAYMENT;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url.includes("/api/message-templates")) {
				return jsonOk({
					items: [
						{
							id: "tpl-tuition-1",
							orgId: "org-1",
							category: "tuition",
							title: "Nhắc học phí mẫu",
							description: "",
							body: "Gửi {{student_name}} - {{invoice_code}} - tổng {{amount}} - còn {{remaining_amount}} - {{pay_link}}",
							sortOrder: 0,
							isDefault: true,
							defaultSlug: "tuition_1",
							createdAt: "",
							updatedAt: "",
						},
					],
					counts: { all: 1, tuition: 1, feedback: 0, daily_lesson: 0 },
				});
			}
			if (url.includes("/payment")) return jsonOk(paymentFixture);
			if (url.includes("/transactions")) return jsonOk(transactionsFixture);
			return jsonOk({});
		}),
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("Invoice detail route (#345)", () => {
	it("renders every invoice field for a partial invoice", async () => {
		const html = await renderDetail();
		expect(html).toContain("INV-ABCDEF12");
		expect(html).toContain("inv-abcdef12");
		expect(html).toContain("Học phí tháng 10");
		expect(html).toContain("15/10");
		expect(html).toContain("CK");
		expect(html).toContain("500.000");
		expect(html).toContain("200.000");
		expect(html).toContain("300.000");
		expect(html).toContain("Nguyễn Văn A");
		expect(html).toContain("IELTS Cơ bản");
		expect(html).toContain("Thu một phần");
		expect(html).toContain("còn 300.000");
		// QR panel + payment link + history row.
		expect(html).toContain("Chuyển khoản theo QR dưới đây");
		expect(html).toContain("/pay/tok-detail-token12345");
		expect(html).toContain("TOSDETAIL1 hoc phi");
		expect(html).toContain("FT200000");
	});

	it("manual mark-paid shows the full amount with the manual note", async () => {
		storeInvoices = [
			invoiceFixture({ status: "paid", paidAmount: 0, due: "" }),
		];
		paymentFixture = { ...paymentFixture, payable: false, reason: "PAID" };
		transactionsFixture = [];
		const html = await renderDetail();
		expect(html).toContain("Đã thu");
		expect(html).toContain("Ghi nhận thủ công");
		expect(html).toContain("Hóa đơn được đánh dấu đã thu thủ công");
	});

	it("legacy invoice (no enrollment, no createdAt, no note) renders em dashes", async () => {
		storeInvoices = [
			invoiceFixture({
				eid: "",
				createdAt: 0,
				note: "",
				paidAmount: 0,
			}),
		];
		const html = await renderDetail();
		expect(html).toContain("Lớp: —");
		// createdAt 0 → "—" trong dl (không render số 0/1970).
		expect(html).not.toContain("01/01/1970");
	});

	it("unknown invoice id throws notFound", async () => {
		currentInvoiceId = "inv-ghost";
		storeInvoices = [];
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		expect(() =>
			renderToStaticMarkup(
				<QueryClientProvider client={client}>
					<InvoiceDetailRoute />
				</QueryClientProvider>,
			),
		).toThrow("not-found");
		currentInvoiceId = "inv-abcdef12";
	});

	it("settled invoice keeps the copy action but hides rotate", async () => {
		paymentFixture = { ...paymentFixture, payable: false, reason: "PAID" };
		const html = await renderDetail();
		expect(html).toContain("Sao chép link thanh toán");
		expect(html).not.toContain("Tạo link mới");
	});

	it("payable invoice shows the rotate confirm flow entry", async () => {
		const html = await renderDetail();
		expect(html).toContain("Tạo link mới");
		expect(html).toContain("Sao chép link thanh toán");
	});
});

describe("usePaidAmountWatch (#345)", () => {
	it("invalidates transactions + kernel only when the paid amount changes", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidate = vi.spyOn(client, "invalidateQueries");

		const { rerender } = renderHook(
			({ paid }: { paid: number | undefined }) =>
				usePaidAmountWatch("inv-abcdef12", paid),
			{
				initialProps: { paid: 0 },
				wrapper: ({ children }: { children: React.ReactNode }) => (
					<QueryClientProvider client={client}>{children}</QueryClientProvider>
				),
			},
		);
		// First observation never invalidates (baseline).
		await waitFor(() => expect(invalidate).not.toHaveBeenCalled());

		// Same value again — no invalidation (value compare, not identity).
		rerender({ paid: 0 });
		await waitFor(() => expect(invalidate).not.toHaveBeenCalled());

		// Money moved — shared caches (transactions, exact kernel, reminders) pulled forward.
		rerender({ paid: 200000 });
		await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
		const keys = invalidate.mock.calls.map(
			(call) => (call[0] as { queryKey: unknown[] }).queryKey,
		);
		expect(keys).toContainEqual(["invoice-transactions", "inv-abcdef12"]);
		expect(keys).toContainEqual(["kernel"]);
		expect(keys).toContainEqual(["kernel", "dashboard", "reminders"]);
		expect(keys).toContainEqual(["billing-timeline"]);
		expect(invalidate).toHaveBeenCalledWith({
			queryKey: ["kernel"],
			exact: true,
		});
	});

	it("heals a stale kernel snapshot on the first observation", async () => {
		// Kernel stale (paidAmount 0 trên màn) + payment lần đầu thấy 200000:
		// tiền đã về TRƯỚC lúc mở trang — phải heal ngay, không nuốt baseline.
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidate = vi.spyOn(client, "invalidateQueries");

		renderHook(
			({ paid }: { paid: number | undefined }) =>
				usePaidAmountWatch("inv-abcdef12", paid, 0),
			{
				initialProps: { paid: 200000 },
				wrapper: ({ children }: { children: React.ReactNode }) => (
					<QueryClientProvider client={client}>{children}</QueryClientProvider>
				),
			},
		);
		await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
		const keys = invalidate.mock.calls.map(
			(call) => (call[0] as { queryKey: unknown[] }).queryKey,
		);
		expect(keys).toContainEqual(["invoice-transactions", "inv-abcdef12"]);
		expect(keys).toContainEqual(["kernel"]);
		expect(keys).toContainEqual(["kernel", "dashboard", "reminders"]);
		expect(keys).toContainEqual(["billing-timeline"]);
		expect(invalidate).toHaveBeenCalledWith({
			queryKey: ["kernel"],
			exact: true,
		});

		// Snapshot khớp payment → lần đầu KHÔNG invalidate thừa.
		const client2 = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidate2 = vi.spyOn(client2, "invalidateQueries");
		renderHook(
			({ paid }: { paid: number | undefined }) =>
				usePaidAmountWatch("inv-abcdef12", paid, 200000),
			{
				initialProps: { paid: 200000 },
				wrapper: ({ children }: { children: React.ReactNode }) => (
					<QueryClientProvider client={client2}>{children}</QueryClientProvider>
				),
			},
		);
		await new Promise((r) => setTimeout(r, 20));
		expect(invalidate2).not.toHaveBeenCalled();
	});

	it("does not carry the baseline across invoices", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidate = vi.spyOn(client, "invalidateQueries");

		const { rerender } = renderHook(
			({ id, paid }: { id: string; paid: number | undefined }) =>
				usePaidAmountWatch(id, paid),
			{
				initialProps: { id: "inv-a", paid: 100000 },
				wrapper: ({ children }: { children: React.ReactNode }) => (
					<QueryClientProvider client={client}>{children}</QueryClientProvider>
				),
			},
		);
		// Điều hướng sang hóa đơn khác (cùng route, không remount): baseline
		// của inv-b là 300000, không được so với 100000 của inv-a.
		rerender({ id: "inv-b", paid: 300000 });
		await new Promise((r) => setTimeout(r, 20));
		expect(invalidate).not.toHaveBeenCalled();
	});
});

describe("InvoiceDetailRoute finance guard (TOS-17 #451)", () => {
	it("redirects to /dashboard with toast instead of throwing notFound when viewer.canAccessFinance is false", async () => {
		storeInvoices = [];
		storeViewer = { role: "ta", canAccessFinance: false };
		navigateSpy.mockClear();
		toast.error.mockClear();
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={client}>
				<InvoiceDetailRoute />
			</QueryClientProvider>,
		);
		await waitFor(() => {
			expect(navigateSpy).toHaveBeenCalledWith({
				to: "/dashboard",
				replace: true,
			});
		});
		expect(toast.error).toHaveBeenCalledWith(
			"Bạn không có quyền xem Sổ công nợ",
			expect.objectContaining({ id: "finance-forbidden" }),
		);
		expect(container.innerHTML).toBe("");
		storeViewer = { role: "teacher", canAccessFinance: true };
	});
});

describe("Invoice detail template composer trigger", () => {
	it("fetches zero template calls until opened, pre-fills invoice & payLink without duplicate payment fetch, and copies text", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const fetchSpy = vi.fn(async (url: string) => {
			if (url.includes("/api/message-templates")) {
				return jsonOk({
					items: [
						{
							id: "tpl-tuition-1",
							orgId: "org-1",
							category: "tuition",
							title: "Nhắc học phí mẫu",
							description: "",
							body: "Gửi {{student_name}} - {{invoice_code}} - tổng {{amount}} - còn {{remaining_amount}} - {{pay_link}}",
							sortOrder: 0,
							isDefault: true,
							defaultSlug: "tuition_1",
							createdAt: "",
							updatedAt: "",
						},
					],
					counts: { all: 1, tuition: 1, feedback: 0, daily_lesson: 0 },
				});
			}
			if (url.includes("/payment")) return jsonOk(paymentFixture);
			if (url.includes("/transactions")) return jsonOk(transactionsFixture);
			return jsonOk({});
		});
		vi.stubGlobal("fetch", fetchSpy);

		await renderDetail();
		expect(
			fetchSpy.mock.calls.some(([u]) =>
				String(u).includes("/api/message-templates"),
			),
		).toBe(false);
		const paymentCallsBefore = fetchSpy.mock.calls.filter(([u]) =>
			String(u).includes("/payment"),
		).length;

		fireEvent.click(screen.getByTestId("invoice-open-template-btn"));

		const studentSelect = (await screen.findByTestId(
			"composer-student-select",
		)) as HTMLSelectElement;
		expect(studentSelect.disabled).toBe(true);
		const preview = (await screen.findByTestId(
			"template-composer-preview",
		)) as HTMLTextAreaElement;
		await waitFor(() => {
			expect(preview.value).toContain("Nguyễn Văn A");
			expect(preview.value).toContain("INV-ABCDEF12");
			expect(preview.value).toContain("500.000");
			expect(preview.value).toContain("300.000");
			expect(preview.value).toContain("/pay/tok-detail-token12345");
		});

		const paymentCallsAfter = fetchSpy.mock.calls.filter(([u]) =>
			String(u).includes("/payment"),
		).length;
		expect(paymentCallsAfter).toBe(paymentCallsBefore);

		fireEvent.click(screen.getByTestId("template-composer-copy-btn"));
		await waitFor(() => {
			expect(writeText).toHaveBeenCalledWith(preview.value);
		});
	});

	it("an old invoice of a student who moved elsewhere keeps the name, without a profile link or a message", async () => {
		storeHistoryStudents = [
			{ ...studentFixture, id: "moved", name: "Học viên Cũ" },
		];
		storeInvoices = [invoiceFixture({ sid: "moved" })];
		await renderDetail();
		const name = screen.getByText("Học viên Cũ");
		expect(name.closest("a")).toBeNull();
		expect(screen.getByText("Không còn học ở đây")).toBeTruthy();

		// Không có liên hệ nào để gửi tin.
		expect(screen.queryByTestId("invoice-open-template-btn")).toBeNull();
	});

	it("still renders Soạn tin học phí button when invoice is already paid", async () => {
		storeInvoices = [invoiceFixture({ status: "paid", paidAmount: 500000 })];
		paymentFixture = { ...paymentFixture, payable: false, reason: "PAID" };
		await renderDetail();
		expect(screen.getByTestId("invoice-open-template-btn")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Đã nhận" })).toBeNull();
	});

	it("stacks invoice stat tiles into one column below sm and guards mobile wrapping (#1451)", async () => {
		storeInvoices = [
			invoiceFixture({ amount: 128_450_000, paidAmount: 14_900_000 }),
		];
		transactionsFixture = [
			{
				...TRANSACTIONS[0],
				amount: 14_900_000,
			},
		];
		await renderDetail();

		const grid = screen.getByTestId("invoice-stat-tiles");
		expect(grid.classList.contains("grid-cols-1")).toBe(true);
		expect(grid.classList.contains("sm:grid-cols-3")).toBe(true);
		expect(grid.classList.contains("grid-cols-3")).toBe(false);

		const leftCol = grid.parentElement;
		expect(leftCol?.classList.contains("min-w-0")).toBe(true);

		for (const label of ["Số tiền", "Đã thu", "Còn lại"]) {
			const numEl = grid.querySelectorAll(":scope > div")[
				["Số tiền", "Đã thu", "Còn lại"].indexOf(label)
			]?.firstElementChild as HTMLElement | undefined;
			expect(numEl?.classList.contains("max-sm:whitespace-nowrap")).toBe(true);
			expect(numEl?.classList.contains("tabular-nums")).toBe(true);
		}
		expect(screen.getByText("128.450.000đ")).toBeTruthy();
		expect(screen.getByText("113.550.000đ")).toBeTruthy();

		const txAmount = screen.getByRole("cell", { name: "14.900.000đ" });
		const txSpan = txAmount.querySelector("span");
		expect(txSpan?.classList.contains("whitespace-nowrap")).toBe(true);
		expect(txSpan?.classList.contains("tabular-nums")).toBe(true);
	});
});
