// @vitest-environment jsdom

import type { StudentInvoiceItem } from "@teacher-os/api/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TuitionList } from "./tuition-list";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
	}) => {
		const href =
			typeof to === "string"
				? to.replace("$invoiceId", params?.invoiceId ?? "")
				: String(to);
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

afterEach(cleanup);

function makeInvoice(
	overrides: Partial<StudentInvoiceItem> = {},
): StudentInvoiceItem {
	return {
		id: "inv-1",
		invoiceCode: "INV-00000001",
		amount: 1000,
		paidAmount: 0,
		amountDue: 1000,
		status: "unpaid",
		due: "2026-12-01",
		type: "Học phí tháng 12",
		...overrides,
	};
}

describe("TuitionList", () => {
	it("uses light card styling with text-destructive on Còn lại when debt remains", () => {
		render(<TuitionList invoices={[makeInvoice()]} />);

		const label = screen.getByText("Còn lại");
		const tile = label.parentElement;
		expect(tile).not.toBeNull();
		expect(tile?.className).toContain("bg-card");
		expect(tile?.className).toContain("border");
		expect(tile?.className).not.toContain("bg-primary");
		expect(tile?.className).not.toContain("bg-muted");

		const valueEl = tile?.children.item(1);
		expect(valueEl?.textContent).toBe("1.000đ");
		expect(valueEl?.className).toContain("text-destructive");
		expect(valueEl?.className).toContain("tabular-nums");
		expect(valueEl?.className).not.toContain("text-primary");
	});

	it("renders 0đ with text-foreground (not text-destructive) when all invoices are settled", () => {
		render(
			<TuitionList
				invoices={[
					makeInvoice({
						id: "inv-paid",
						amount: 1000,
						paidAmount: 0,
						amountDue: 1000,
						status: "paid",
					}),
				]}
			/>,
		);

		const label = screen.getByText("Còn lại");
		const tile = label.parentElement;
		expect(tile?.className).toContain("bg-card");
		expect(tile?.className).not.toContain("bg-primary");

		const valueEl = tile?.children.item(1);
		expect(valueEl?.textContent).toBe("0đ");
		expect(valueEl?.className).toContain("text-foreground");
		expect(valueEl?.className).not.toContain("text-destructive");
	});

	it("keeps large VND amounts on one line with symmetric auto-stacking tiles (#1451)", () => {
		const { container } = render(
			<TuitionList
				invoices={[
					makeInvoice({
						id: "inv-large",
						amount: 128_450_000,
						paidAmount: 0,
						amountDue: 128_450_000,
						status: "unpaid",
					}),
					makeInvoice({
						id: "inv-settled",
						amount: 14_900_000,
						paidAmount: 14_900_000,
						amountDue: 0,
						status: "paid",
					}),
				]}
			/>,
		);

		const section = container.querySelector("section");
		expect(section?.classList.contains("p-4")).toBe(true);
		expect(section?.classList.contains("sm:p-6")).toBe(true);

		const stats = screen.getByTestId("student-tuition-stats");
		for (const cls of [
			"flex",
			"flex-wrap",
			"sm:grid",
			"sm:grid-cols-2",
			"sm:gap-4",
		]) {
			expect(stats.classList.contains(cls)).toBe(true);
		}

		for (const labelText of ["Đã đóng", "Còn lại"]) {
			const tile = screen.getByText(labelText).parentElement as HTMLElement;
			for (const cls of [
				"min-w-max",
				"grow",
				"basis-[calc(50%-0.5rem)]",
				"p-3",
				"sm:min-w-0",
				"sm:basis-auto",
				"sm:p-4",
			]) {
				expect(tile.classList.contains(cls)).toBe(true);
			}
			const valueEl = tile.children.item(1) as HTMLElement;
			expect(valueEl.classList.contains("whitespace-nowrap")).toBe(true);
			expect(valueEl.classList.contains("text-base")).toBe(true);
			expect(valueEl.classList.contains("sm:text-lg")).toBe(true);
			expect(valueEl.classList.contains("tabular-nums")).toBe(true);
			expect(valueEl.classList.contains("break-words")).toBe(false);
		}

		const links = screen.getAllByRole("link");
		expect(links).toHaveLength(2);
		for (const link of links) {
			expect(link.classList.contains("flex-wrap")).toBe(true);
			expect(link.classList.contains("sm:flex-nowrap")).toBe(true);
		}
	});
});
