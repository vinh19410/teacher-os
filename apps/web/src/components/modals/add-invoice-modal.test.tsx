// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDateInputValue } from "@/lib/date-input";
import { itFollowsTheKernelFormContract } from "@/test/kernel-form-contract";
import {
	classRow,
	enrollmentRow,
	invoiceRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import { AddInvoiceModal } from "./add-invoice-modal";

const enrolled = () =>
	snapshotFixture({
		classes: [classRow({ id: "cl-1", name: "IELTS Writing" })],
		students: [studentRow({ id: "st-1", name: "Học viên Một" })],
		enrollments: [
			enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
		],
	});

function chooseFreeAmount(dialog: HTMLElement) {
	fireEvent.click(within(dialog).getByRole("radio", { name: /Nhập số tiền/ }));
}

function typeAmount(dialog: HTMLElement, value: string) {
	chooseFreeAmount(dialog);
	fireEvent.change(within(dialog).getByLabelText(/Số tiền \(VND\)/), {
		target: { value },
	});
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("AddInvoiceModal", () => {
	itFollowsTheKernelFormContract({
		snapshot: enrolled,
		render: (onClose) => <AddInvoiceModal open onClose={onClose} />,
		fill: (dialog) => typeAmount(dialog, "400000"),
		submit: "Tạo hóa đơn",
		expectedWrite: {
			path: "/api/invoices",
			body: {
				enrollmentId: "en-1",
				amount: 400000,
				due: formatDateInputValue(new Date()),
				note: "",
			},
		},
	});

	it("names each enrollment by student and class", async () => {
		startKernelServer(enrolled());
		renderWithKernel(<AddInvoiceModal open onClose={() => {}} />);
		const dialog = await screen.findByRole("dialog");
		chooseFreeAmount(dialog);
		expect(
			within(dialog).getByRole("option", {
				name: "Học viên Một · IELTS Writing",
			}),
		).toBeTruthy();
	});

	it("does not offer a student who moved elsewhere", async () => {
		startKernelServer({
			...enrolled(),
			historyStudents: [{ id: "moved", name: "Học viên Cũ" }],
			enrollments: [
				enrollmentRow({ id: "en-0", classId: "cl-1", studentId: "moved" }),
				enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
			],
		});
		renderWithKernel(<AddInvoiceModal open onClose={() => {}} />);
		const dialog = await screen.findByRole("dialog");
		chooseFreeAmount(dialog);
		expect(
			within(dialog)
				.getAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["Học viên Một · IELTS Writing"]);
	});

	it("requires an amount before writing", async () => {
		const server = startKernelServer(enrolled());
		renderWithKernel(<AddInvoiceModal open onClose={() => {}} />);
		const dialog = await screen.findByRole("dialog");
		chooseFreeAmount(dialog);
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Tạo hóa đơn" }),
		);
		expect(
			await within(dialog).findByText("Vui lòng nhập số tiền."),
		).toBeTruthy();
		expect(server.writes).toEqual([]);
	});

	it("starts a fresh session on every open: values, field errors and a pending notice", async () => {
		const server = startKernelServer(enrolled(), (_req, srv) => {
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return undefined;
		});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Reopenable />);
		fireEvent.click(await screen.findByRole("button", { name: "open" }));
		let dialog = screen.getByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText("Ghi chú"), {
			target: { value: "học phí tháng 10" },
		});
		typeAmount(dialog, "400000");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Tạo hóa đơn" }),
		);
		await within(dialog).findByRole("button", { name: "Tải lại" });
		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));

		server.snapshotReply = undefined;
		fireEvent.click(screen.getByRole("button", { name: "open" }));
		dialog = screen.getByRole("dialog");
		expect(
			(within(dialog).getByLabelText("Ghi chú") as HTMLTextAreaElement).value,
		).toBe("");
		chooseFreeAmount(dialog);
		expect(
			(within(dialog).getByLabelText(/Số tiền \(VND\)/) as HTMLInputElement)
				.value,
		).toBe("");
		expect(
			within(dialog).queryByRole("button", { name: "Tải lại" }),
		).toBeNull();
		await waitFor(() =>
			expect(
				(
					within(dialog).getByRole("button", {
						name: "Tạo hóa đơn",
					}) as HTMLButtonElement
				).disabled,
			).toBe(false),
		);
	});
});

describe("AddInvoiceModal for a tuition installment", () => {
	const twoClasses = (invoices: ReturnType<typeof invoiceRow>[] = []) =>
		snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS Writing", tuitionFee: 9_999_999 }),
				classRow({ id: "cl-2", name: "IELTS Speaking", tuitionFee: null }),
				classRow({ id: "cl-3", name: "TOEIC", tuitionFee: 4_000_000 }),
			],
			students: [
				studentRow({ id: "st-1", name: "Học viên Một" }),
				studentRow({ id: "st-2", name: "Học viên Hai" }),
			],
			enrollments: [
				enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
				enrollmentRow({ id: "en-2", classId: "cl-2", studentId: "st-1" }),
				enrollmentRow({ id: "en-3", classId: "cl-3", studentId: "st-2" }),
			],
			invoices,
		});
	const openDialog = async (snapshot = twoClasses()) => {
		const server = startKernelServer(snapshot);
		renderWithKernel(<AddInvoiceModal open onClose={() => {}} />);
		return { server, dialog: await screen.findByRole("dialog") };
	};
	const select = (dialog: HTMLElement, label: string, value: string) =>
		fireEvent.change(within(dialog).getByLabelText(label), {
			target: { value },
		});
	const amountOf = (dialog: HTMLElement) =>
		(within(dialog).getByLabelText(/Số tiền \(VND\)/) as HTMLInputElement)
			.value;
	const submit = (dialog: HTMLElement) =>
		within(dialog).getByRole("button", {
			name: "Tạo hóa đơn",
		}) as HTMLButtonElement;

	it("works out the amount of each installment and sends which one it is", async () => {
		const { server, dialog } = await openDialog();
		expect(amountOf(dialog)).toBe("4.999.999đ");
		select(dialog, "Lần đóng *", "2");
		expect(amountOf(dialog)).toBe("5.000.000đ");
		fireEvent.click(submit(dialog));
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0]?.body).toMatchObject({
			enrollmentId: "en-1",
			amount: 5_000_000,
			installment: 2,
		});
	});

	it("lists only the classes of the chosen student", async () => {
		const { dialog } = await openDialog();
		const classNames = () =>
			within(within(dialog).getByLabelText("Khóa học *"))
				.getAllByRole("option")
				.map((option) => option.textContent);
		expect(classNames()).toEqual(["IELTS Writing", "IELTS Speaking"]);
		select(dialog, "Học viên *", "st-2");
		expect(classNames()).toEqual(["TOEIC"]);
		expect(amountOf(dialog)).toBe("2.000.000đ");
	});

	it("explains a class without a fee and refuses to submit", async () => {
		const { dialog } = await openDialog();
		select(dialog, "Khóa học *", "en-2");
		expect(within(dialog).getByText(/chưa đặt học phí/)).toBeTruthy();
		expect(submit(dialog).disabled).toBe(true);
	});

	it("moves on to the second installment and warns before repeating the first", async () => {
		const { dialog } = await openDialog(
			twoClasses([invoiceRow({ enrollmentId: "en-1", type: "Học phí lần 1" })]),
		);
		expect(amountOf(dialog)).toBe("5.000.000đ");
		expect(within(dialog).queryByText(/đã có hóa đơn/)).toBeNull();
		select(dialog, "Lần đóng *", "1");
		expect(
			within(dialog).getByText(/đã có hóa đơn Học phí lần 1/),
		).toBeTruthy();
		expect(submit(dialog).disabled).toBe(false);
	});

	it("mentions money already collected through a free-amount invoice", async () => {
		const { dialog } = await openDialog(
			twoClasses([
				invoiceRow({
					enrollmentId: "en-1",
					type: "",
					amount: 3_000_000,
					paidAmount: 3_000_000,
					status: "paid",
				}),
			]),
		);
		expect(
			within(dialog).getByText(
				/đã có hóa đơn khác cho lớp, đã thu 3\.000\.000đ/,
			),
		).toBeTruthy();
		select(dialog, "Khóa học *", "en-2");
		expect(within(dialog).queryByText(/đã có hóa đơn khác/)).toBeNull();
	});
});

function Reopenable() {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				open
			</button>
			<AddInvoiceModal open={open} onClose={() => setOpen(false)} />
		</>
	);
}
