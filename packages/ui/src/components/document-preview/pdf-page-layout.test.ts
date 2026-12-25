import { describe, expect, it } from "vitest";
import {
	layoutPdfPages,
	pdfPageWindow,
	pdfScrollAnchor,
	scrollTopForAnchor,
} from "./pdf-page-layout";

const a4 = { width: 600, height: 800 };
const slide = { width: 800, height: 400 };
const repeat = (size: typeof a4, count: number) =>
	Array.from({ length: count }, () => size);

describe("layoutPdfPages", () => {
	it("stacks mixed-size pages without overlap", () => {
		const { pages, width, height } = layoutPdfPages([a4, slide, a4], 1);
		expect(pages.map((p) => p.top)).toEqual([12, 824, 1236]);
		expect({ width, height }).toEqual({ width: 824, height: 2048 });
	});
});

describe("pdfPageWindow", () => {
	it("follows the page at the middle of the frame", () => {
		const layout = layoutPdfPages(repeat(a4, 10), 1);
		expect(pdfPageWindow(layout, 0, 600).current).toBe(0);
		expect(pdfPageWindow(layout, 500, 600).current).toBe(0);
		expect(pdfPageWindow(layout, 530, 600).current).toBe(1);
	});

	it("reports the last page at the end even when it never reaches the middle", () => {
		const layout = layoutPdfPages([a4, a4, { width: 600, height: 100 }], 1);
		const end = layout.height - 600;
		expect(pdfPageWindow(layout, end, 600).current).toBe(2);
		expect(pdfPageWindow(layout, end - 0.6, 600).current).toBe(2);
	});

	it("reports page 1 when the whole document fits in the frame", () => {
		const layout = layoutPdfPages(repeat(slide, 2), 0.5);
		expect(pdfPageWindow(layout, 0, 900).current).toBe(0);
	});

	it("bounds mounted pages and keeps the current page mounted for degenerate page sizes", () => {
		const layout = layoutPdfPages(repeat({ width: 600, height: 0 }, 5000), 1);
		for (const top of [0, 30_000, layout.height - 600]) {
			const { first, last, current } = pdfPageWindow(layout, top, 600);
			expect(last - first + 1).toBeLessThanOrEqual(24);
			expect(current).toBeGreaterThanOrEqual(first);
			expect(current).toBeLessThanOrEqual(last);
		}
	});
});

describe("scroll anchor", () => {
	it("keeps the same point in the middle of the frame across zoom levels", () => {
		const before = layoutPdfPages([a4, slide, a4, a4], 1);
		const after = layoutPdfPages([a4, slide, a4, a4], 2);
		const anchor = pdfScrollAnchor(before, 1400, 600);
		const top = scrollTopForAnchor(after, anchor, 600);
		expect(pdfScrollAnchor(after, top, 600)).toEqual(anchor);
	});

	it("stays at the top of the document when zooming from the top", () => {
		const layout = layoutPdfPages(repeat(a4, 3), 1);
		expect(
			scrollTopForAnchor(layout, pdfScrollAnchor(layout, 0, 600), 600),
		).toBe(0);
	});

	it("stays on a short last page when zooming in from the end", () => {
		const sizes = [a4, { width: 600, height: 100 }];
		const before = layoutPdfPages(sizes, 1);
		const after = layoutPdfPages(sizes, 2);
		const anchor = pdfScrollAnchor(before, before.height - 600, 600);
		const top = Math.min(
			scrollTopForAnchor(after, anchor, 600),
			after.height - 600,
		);
		expect(pdfPageWindow(after, top, 600).current).toBe(1);
	});
});
