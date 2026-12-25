import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getDocumentMock = vi.hoisted(() => vi.fn());

vi.mock("pdfjs-dist", () => ({
	GlobalWorkerOptions: { workerSrc: "" },
	getDocument: getDocumentMock,
}));

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
	default: "blob:worker",
}));

import { BlobDocumentThumbnail, BlobDocumentView } from "./blob-document-view";

afterEach(() => {
	cleanup();
	getDocumentMock.mockReset();
});

beforeEach(() => {
	vi.restoreAllMocks();
});

describe("BlobDocumentThumbnail", () => {
	it("renders PDF page 1 scaled to cover the thumbnail and cleans up pdfjs tasks on unmount", async () => {
		const renderCancel = vi.fn();
		const docDestroy = vi.fn();
		const pageRender = vi.fn(() => ({
			cancel: renderCancel,
			promise: Promise.resolve(),
		}));
		const getPage = vi.fn(async () => ({
			getViewport: ({ scale }: { scale: number }) => ({
				width: 595 * scale,
				height: 842 * scale,
			}),
			render: pageRender,
		}));
		getDocumentMock.mockReturnValue({
			promise: Promise.resolve({ numPages: 2, getPage }),
			destroy: docDestroy,
		});

		const getContextSpy = vi
			.spyOn(HTMLCanvasElement.prototype, "getContext")
			.mockReturnValue({} as CanvasRenderingContext2D);

		const { container, unmount } = render(
			<BlobDocumentThumbnail
				blobUrl="blob:pdf-1"
				mimeType="application/pdf"
				label="Nội dung Đề 1"
			/>,
		);

		await waitFor(() => expect(getPage).toHaveBeenCalledWith(1));
		await waitFor(() => expect(pageRender).toHaveBeenCalledTimes(1));

		const canvas = container.querySelector("canvas");
		expect(canvas?.getAttribute("aria-label")).toBe("Nội dung Đề 1");
		expect(canvas?.style.width).toBe("96px");
		expect(getContextSpy).toHaveBeenCalledWith("2d");

		unmount();
		expect(renderCancel).toHaveBeenCalledTimes(1);
		expect(docDestroy).toHaveBeenCalledTimes(1);
	});

	it("renders PDF error fallback when pdfjs fails to open the document", async () => {
		getDocumentMock.mockReturnValue({
			promise: Promise.reject(new Error("Invalid PDF")),
			destroy: vi.fn(),
		});

		render(
			<BlobDocumentThumbnail
				blobUrl="blob:bad-pdf"
				mimeType="application/pdf"
				label="Nội dung Hỏng"
			/>,
		);

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toBe("Lỗi PDF");
	});

	it("renders cover image and shows image error fallback when loading fails", () => {
		render(
			<BlobDocumentThumbnail
				blobUrl="blob:img-1"
				mimeType="image/png"
				label="Nội dung Sơ đồ"
			/>,
		);

		const img = screen.getByRole("img", { name: "Nội dung Sơ đồ" });
		expect(img.getAttribute("src")).toBe("blob:img-1");
		expect(img.className).toContain("object-cover");

		fireEvent.error(img);
		expect(screen.getByRole("alert").textContent).toBe("Lỗi ảnh");
	});
});

describe("BlobDocumentView with a PDF", () => {
	const FRAME_HEIGHT = 600;

	function mockPdf(
		numPages: number,
		{
			size = () => ({ width: 600, height: 800 }),
			brokenPages = [],
		}: {
			size?: (page: number) => { width: number; height: number };
			brokenPages?: number[];
		} = {},
	) {
		const cancelled: number[] = [];
		const rendered: number[] = [];
		const released: number[] = [];
		const getPage = vi.fn(async (page: number) => {
			if (brokenPages.includes(page)) throw new Error("Broken page");
			return {
				getViewport: ({ scale }: { scale: number }) => ({
					width: size(page).width * scale,
					height: size(page).height * scale,
				}),
				render: () => {
					rendered.push(page);
					return {
						cancel: () => cancelled.push(page),
						promise: Promise.resolve(),
					};
				},
				cleanup: () => released.push(page),
			};
		});
		getDocumentMock.mockReturnValue({
			promise: Promise.resolve({ numPages, getPage }),
			destroy: vi.fn(),
		});
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
			{} as CanvasRenderingContext2D,
		);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
			FRAME_HEIGHT,
		);
		return { cancelled, rendered, released, getPage };
	}

	const renderPdf = () =>
		render(
			<BlobDocumentView
				blobUrl="blob:pdf"
				mimeType="application/pdf"
				label="Nội dung Giáo trình"
			/>,
		);
	const frame = () =>
		screen.getByRole("region", { name: "Nội dung Giáo trình" });
	const indicator = () => screen.getByTestId("pdf-page-indicator").textContent;
	const mountedPages = () =>
		screen
			.queryAllByRole("img")
			.map((el) => Number(el.getAttribute("aria-label")?.split("trang ")[1]));
	const scrollTo = (top: number) =>
		fireEvent.scroll(frame(), { target: { scrollTop: top } });

	it("scrolls through every page without page buttons and tracks the current page", async () => {
		const { rendered } = mockPdf(3);
		renderPdf();
		await waitFor(() => expect(rendered).toContain(1));

		expect(indicator()).toBe("Trang 1 / 3");
		expect(
			screen.queryByRole("button", { name: /Trang (trước|sau)/ }),
		).toBeNull();
		expect(frame().tabIndex).toBe(0);

		scrollTo(824);
		expect(indicator()).toBe("Trang 2 / 3");
		scrollTo(3 * 812 + 12 - FRAME_HEIGHT);
		expect(indicator()).toBe("Trang 3 / 3");
		await waitFor(() => expect(rendered).toContain(3));
	});

	it("mounts only pages near the viewport of a long PDF and releases pages scrolled away", async () => {
		const { rendered, cancelled, released } = mockPdf(122);
		renderPdf();
		await waitFor(() => expect(rendered).toContain(1));
		expect(mountedPages()).toEqual([1, 2]);

		const firstCanvas = screen.getByRole("img", {
			name: /trang 1$/,
		}) as HTMLCanvasElement;
		expect(firstCanvas.width).toBe(600);
		scrollTo(60 * 812 + 12);
		expect(firstCanvas.width).toBe(0);
		expect(indicator()).toBe("Trang 61 / 122");
		expect(mountedPages()).toEqual([60, 61, 62]);
		await waitFor(() => expect(rendered).toContain(61));
		expect(cancelled).toContain(1);
		expect(released).toContain(1);
		expect(rendered).not.toContain(30);
	});

	it("keeps the page being read when zoom changes", async () => {
		const { rendered } = mockPdf(20);
		renderPdf();
		await waitFor(() => expect(rendered).toContain(1));
		scrollTo(9 * 812 + 12);
		expect(indicator()).toBe("Trang 10 / 20");

		fireEvent.click(screen.getByRole("button", { name: "Phóng to" }));
		expect(screen.getByTestId("zoom-level").textContent).toBe("110%");
		expect(frame().scrollTop).toBeGreaterThan(9 * 812 + 12);
		expect(indicator()).toBe("Trang 10 / 20");
		expect(mountedPages()).toContain(10);
	});

	it("corrects the layout when a nearby page turns out to have another size", async () => {
		mockPdf(3, {
			size: (page) => ({ width: 600, height: page === 2 ? 300 : 800 }),
		});
		renderPdf();
		await waitFor(() =>
			expect(
				(frame().firstElementChild as HTMLElement | null)?.style.height,
			).toBe("1948px"),
		);
	});

	it("keeps the reading position when a page above has another size", async () => {
		mockPdf(20, {
			size: (page) => ({ width: 600, height: page === 9 ? 300 : 800 }),
		});
		renderPdf();
		await screen.findByRole("img", { name: /trang 1$/ });
		// Giữa khung nằm 200px dưới mép trên của trang 10.
		scrollTo(9 * 812 + 12 - 100);
		await waitFor(() => expect(frame().scrollTop).toBe(9 * 812 + 12 - 600));
		expect(indicator()).toBe("Trang 10 / 20");
	});

	it("retries a page that cannot be drawn when zoom changes", async () => {
		mockPdf(1);
		vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
		renderPdf();
		await screen.findByRole("alert");
		fireEvent.click(screen.getByRole("button", { name: "Thu nhỏ" }));
		expect(screen.queryByRole("alert")).toBeNull();
		await waitFor(() => expect(mountedPages()).toEqual([1]));
		fireEvent.click(screen.getByRole("button", { name: "Phóng to" }));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(mountedPages()).toEqual([1]);
	});

	it("reports a broken page in place and keeps the other pages readable", async () => {
		const { rendered } = mockPdf(3, { brokenPages: [2] });
		renderPdf();
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toBe("Không hiển thị được trang 2.");
		expect(rendered).toContain(1);
		expect(indicator()).toBe("Trang 1 / 3");
	});

	it("keeps later pages readable when page 1 is broken", async () => {
		const { rendered } = mockPdf(3, { brokenPages: [1] });
		renderPdf();
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toBe("Không hiển thị được trang 1.");
		await waitFor(() => expect(rendered).toContain(2));
	});

	it("does not open pages that are only scrolled past", async () => {
		const { rendered, getPage } = mockPdf(122);
		renderPdf();
		await waitFor(() => expect(rendered).toContain(1));
		scrollTo(30 * 812);
		scrollTo(60 * 812 + 12);
		await waitFor(() => expect(rendered).toContain(61));
		expect(getPage).not.toHaveBeenCalledWith(30);
	});

	it("replaces the viewer with an error when the PDF cannot be opened", async () => {
		getDocumentMock.mockReturnValue({
			promise: Promise.reject(new Error("Invalid PDF")),
			destroy: vi.fn(),
		});
		renderPdf();
		expect((await screen.findByRole("alert")).textContent).toContain(
			"Không đọc được nội dung PDF này",
		);
		expect(screen.queryByRole("region")).toBeNull();
	});
});
