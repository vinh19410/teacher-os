/** Kích thước một trang PDF ở tỉ lệ 1 (px CSS). */
export type PdfPageSize = { width: number; height: number };

export type PdfPageBox = PdfPageSize & { top: number };

export type PdfPageLayout = {
	pages: PdfPageBox[];
	width: number;
	height: number;
};

/** Vị trí đọc: điểm nằm trong trang `index`, cách mép trên `fraction` lần chiều cao trang. */
export type PdfScrollAnchor = { index: number; fraction: number };

/** Các trang cần có canvas (chỉ số từ 0, gồm cả hai đầu) và trang đang đọc. */
export type PdfPageWindow = { first: number; last: number; current: number };

export const PDF_PAGE_GAP = 12;
// PDF khai báo trang cực thấp có thể nhét hàng nghìn trang vào một khung nhìn;
// chặn số canvas để kích thước trang trong file không quyết định bộ nhớ.
const MAX_MOUNTED_PAGES = 24;

/** Xếp các trang theo chiều dọc, chừa khoảng cách quanh mỗi trang. */
export function layoutPdfPages(
	sizes: readonly PdfPageSize[],
	scale: number,
): PdfPageLayout {
	const scaled = sizes.map((size) => ({
		width: Math.max(1, Math.floor(size.width * scale) || 1),
		height: Math.max(1, Math.floor(size.height * scale) || 1),
	}));
	const widest = scaled.reduce((max, page) => Math.max(max, page.width), 0);
	let top = PDF_PAGE_GAP;
	const pages = scaled.map((page) => {
		const box = { ...page, top };
		top += page.height + PDF_PAGE_GAP;
		return box;
	});
	return { pages, width: widest + 2 * PDF_PAGE_GAP, height: top };
}

/** Trang cuối cùng bắt đầu ở hoặc trước `y` (trang đầu nếu `y` nằm trên nó). */
function pageIndexAt(layout: PdfPageLayout, y: number): number {
	let low = 0;
	let high = layout.pages.length - 1;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if ((layout.pages[mid]?.top ?? 0) <= y) low = mid;
		else high = mid - 1;
	}
	return low;
}

/**
 * Trang đang đọc là trang ở giữa khung; riêng khi đã cuộn hết thì là trang
 * cuối, vì trang cuối thấp có thể không bao giờ chạm tới giữa khung.
 */
export function pdfPageWindow(
	layout: PdfPageLayout,
	scrollTop: number,
	frameHeight: number,
): PdfPageWindow {
	const lastIndex = layout.pages.length - 1;
	const atTop = scrollTop <= 0;
	// Trình duyệt làm tròn scrollTop nên chừa 1px khi so với đáy.
	const atBottom = scrollTop + frameHeight >= layout.height - 1;
	const current = atTop
		? 0
		: atBottom
			? lastIndex
			: pageIndexAt(layout, scrollTop + frameHeight / 2);
	const first = pageIndexAt(layout, scrollTop - frameHeight);
	const last = pageIndexAt(layout, scrollTop + 2 * frameHeight);
	if (last - first < MAX_MOUNTED_PAGES) return { first, last, current };
	const cappedFirst = Math.max(
		0,
		Math.min(
			current - MAX_MOUNTED_PAGES / 2,
			layout.pages.length - MAX_MOUNTED_PAGES,
		),
	);
	return {
		first: cappedFirst,
		last: cappedFirst + MAX_MOUNTED_PAGES - 1,
		current,
	};
}

/**
 * Ghi lại điểm giữa khung theo trang đang đọc; `null` khi đang ở đầu tài liệu
 * để đổi zoom vẫn ở đầu. Ở cuối tài liệu trang đang đọc có thể nằm dưới giữa
 * khung, khi đó neo vào mép trên của nó để đổi zoom không lùi về trang trước.
 */
export function pdfScrollAnchor(
	layout: PdfPageLayout,
	scrollTop: number,
	frameHeight: number,
): PdfScrollAnchor | null {
	if (scrollTop <= 0) return null;
	const index = pdfPageWindow(layout, scrollTop, frameHeight).current;
	const page = layout.pages[index];
	if (!page) return null;
	const middle = scrollTop + frameHeight / 2;
	return { index, fraction: Math.max(0, (middle - page.top) / page.height) };
}

/** `scrollTop` đưa điểm đã ghi trở lại giữa khung trong layout mới. */
export function scrollTopForAnchor(
	layout: PdfPageLayout,
	anchor: PdfScrollAnchor | null,
	frameHeight: number,
): number {
	const page = anchor && layout.pages[anchor.index];
	if (!page) return 0;
	return Math.max(
		0,
		page.top + anchor.fraction * page.height - frameHeight / 2,
	);
}
