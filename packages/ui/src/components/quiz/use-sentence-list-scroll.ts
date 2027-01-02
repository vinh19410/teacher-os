import { prefersReducedMotion } from "@teacher-os/ui/hooks/use-scroll-active-tab";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

/** Phần câu trước còn lộ phía trên khi danh sách cuộn tới câu mới. */
const PEEK_PX = 40;
const EPSILON_PX = 1;
/** Danh sách lộ ít hơn chừng này thì coi như đang nằm ngoài màn hình. */
const MIN_SPAN_PX = 80;

/** Đầu trang và video bám dính có thể đè lên đầu danh sách: trả về mép dưới của chúng. */
function uncoveredTop(list: HTMLElement, box: DOMRect): number {
	let top = Math.max(box.top, 0);
	if (typeof document.elementFromPoint !== "function") return top;
	const x = box.left + box.width / 2;
	while (top < box.bottom) {
		const cover = document.elementFromPoint(x, top + EPSILON_PX);
		if (!cover || list.contains(cover)) break;
		const { bottom } = cover.getBoundingClientRect();
		if (bottom <= top) break;
		top = bottom;
	}
	return top;
}

/**
 * Phần danh sách người học thật sự thấy: bỏ phần bị màn hình cắt và phần bị che.
 * Danh sách nằm ngoài màn hình thì lấy cả khung.
 */
function visibleSpan(list: HTMLElement) {
	const box = list.getBoundingClientRect();
	const top = uncoveredTop(list, box);
	const bottom = Math.min(box.bottom, window.innerHeight);
	return bottom - top >= MIN_SPAN_PX
		? { top, bottom }
		: { top: box.top, bottom: box.bottom };
}

function isVisible(list: HTMLElement, row: Element): boolean {
	const { top, bottom } = row.getBoundingClientRect();
	const span = visibleSpan(list);
	return (
		top >= span.top - EPSILON_PX &&
		(bottom <= span.bottom + EPSILON_PX ||
			// Câu cao hơn phần đang lộ: thấy từ đầu câu là hết mức có thể.
			top <= span.top + EPSILON_PX)
	);
}

function offsetInList(list: HTMLElement, row: Element): number {
	return row.getBoundingClientRect().top - list.getBoundingClientRect().top;
}

/**
 * Màn hình cắt mất phần dưới danh sách thì mấy câu cuối cuộn hết cỡ vẫn nằm
 * ngoài màn hình. Chừa thêm khoảng trống cuối danh sách, vừa đủ để cuộn tới `top`.
 */
function reserveRoomBelow(list: HTMLElement, top: number): void {
	if (list.scrollHeight <= list.clientHeight) return;
	const reserved = Number.parseFloat(list.style.paddingBottom) || 0;
	const furthest = list.scrollHeight - reserved - list.clientHeight;
	const missing = Math.ceil(top - furthest);
	list.style.paddingBottom = missing > 0 ? `${missing}px` : "";
}

/** Trang cuộn làm danh sách lộ thêm thì thu lại khoảng trống đã chừa, khỏi để trắng. */
function releaseRoomBelow(list: HTMLElement): void {
	const reserved = Number.parseFloat(list.style.paddingBottom) || 0;
	const last = list.lastElementChild;
	if (!reserved || !last) return;
	const bottom = Math.min(
		list.getBoundingClientRect().bottom,
		window.innerHeight,
	);
	const blank = Math.min(
		reserved,
		bottom - last.getBoundingClientRect().bottom,
	);
	if (blank <= EPSILON_PX) return;
	list.scrollTop -= blank;
	list.style.paddingBottom = blank < reserved ? `${reserved - blank}px` : "";
}

/** Cuộn riêng danh sách; `scrollIntoView` sẽ kéo cả trang theo. */
function scrollToRow(
	list: HTMLElement,
	row: Element | undefined,
	behavior: ScrollBehavior,
): void {
	if (!row) return;
	const visible = isVisible(list, row);
	let top = list.scrollTop;
	if (!visible) {
		const { top: rowTop, height } = row.getBoundingClientRect();
		const span = visibleSpan(list);
		const spare = Math.max(0, span.bottom - span.top - height);
		const rowAtTop = top + rowTop - span.top;
		// Cuộn quá chỗ câu cuối chạm mép dưới thì chỉ lộ ra khoảng trắng.
		const lastBottom = list.lastElementChild?.getBoundingClientRect().bottom;
		const furthest = top + (lastBottom ?? span.bottom) - span.bottom;
		top = Math.max(
			0,
			Math.min(
				rowAtTop - Math.min(PEEK_PX, spare),
				Math.max(furthest, rowAtTop - spare),
			),
		);
		reserveRoomBelow(list, top);
	}
	if (typeof list.scrollTo !== "function") {
		list.scrollTop = top;
		return;
	}
	// Câu đã thấy thì cuộn tại chỗ, để hủy lần cuộn mượt còn dở.
	list.scrollTo({ top, behavior: visible ? "instant" : behavior });
}

function scrollParentOf(element: HTMLElement): Element | null {
	for (let node = element.parentElement; node; node = node.parentElement) {
		if (
			node.scrollHeight > node.clientHeight &&
			/auto|scroll/.test(getComputedStyle(node).overflowY)
		) {
			return node;
		}
	}
	return document.scrollingElement;
}

interface PendingHold {
	before: number;
	cancel: () => void;
}

/**
 * Nội dung phía trên nút vừa bấm đổi chiều cao thì nút trượt khỏi ngón tay.
 * Chờ trình duyệt tự bù xong rồi mới bù phần còn thiếu (Safari không tự bù).
 * Bấm liền hai lần thì tính từ vị trí của lần đầu; người học tự cuộn thì thôi.
 */
function holdInPlace(
	element: HTMLElement,
	pendingRef: RefObject<PendingHold | null>,
): void {
	const before =
		pendingRef.current?.before ?? element.getBoundingClientRect().top;
	pendingRef.current?.cancel();
	const controller = new AbortController();
	const { signal } = controller;
	const cancel = () => {
		controller.abort();
		pendingRef.current = null;
	};
	pendingRef.current = { before, cancel };
	for (const type of ["wheel", "touchmove"]) {
		window.addEventListener(type, cancel, { passive: true, signal });
	}
	requestAnimationFrame(() =>
		requestAnimationFrame(() => {
			if (signal.aborted) return;
			cancel();
			const shift = element.getBoundingClientRect().top - before;
			const parent = scrollParentOf(element);
			if (parent && Math.abs(shift) > EPSILON_PX) parent.scrollTop += shift;
		}),
	);
}

/**
 * Giữ câu đang luyện trong phần nhìn thấy của danh sách khi đổi câu, khi bật/tắt
 * bản dịch hay phiên âm và khi danh sách đổi bề rộng. Người học tự cuộn đi chỗ khác thì thôi
 * bám cho tới lần đổi câu kế tiếp.
 */
export function useSentenceListScroll(
	listRef: RefObject<HTMLOListElement | null>,
	activeIndex: number,
	/** Đổi khi mỗi dòng hiện thêm hay bớt nội dung (bản dịch, phiên âm). */
	rowContent: string,
): { beforeToggle: (button: HTMLElement) => void } {
	const mountedRef = useRef(false);
	const followingRef = useRef(true);
	const activeIndexRef = useRef(activeIndex);
	const shownRef = useRef(rowContent);
	const holdRef = useRef<PendingHold | null>(null);
	const keepRef = useRef<{ row: Element; offset: number } | null>(null);

	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list) return;
		activeIndexRef.current = activeIndex;
		followingRef.current = true;
		scrollToRow(
			list,
			list.children[activeIndex],
			mountedRef.current && !prefersReducedMotion() ? "smooth" : "instant",
		);
		mountedRef.current = true;
	}, [activeIndex, listRef]);

	useLayoutEffect(() => {
		if (shownRef.current === rowContent) return;
		shownRef.current = rowContent;
		const list = listRef.current;
		if (!list) return;
		const keep = keepRef.current;
		keepRef.current = null;
		if (keep) list.scrollTop += offsetInList(list, keep.row) - keep.offset;
		if (followingRef.current) {
			scrollToRow(list, list.children[activeIndexRef.current], "instant");
		}
	}, [listRef, rowContent]);

	useEffect(() => {
		const list = listRef.current;
		if (!list) return;
		const stopFollowing = () => {
			followingRef.current = false;
			// Phiên âm có thể về sau lúc bấm nút: chỗ người học vừa cuộn tới mới là đúng.
			keepRef.current = null;
		};
		const onPointerDown = (event: PointerEvent) => {
			// Bấm vào thanh cuộn thì đích là chính danh sách, không phải một câu.
			if (event.target === list) stopFollowing();
		};
		list.addEventListener("wheel", stopFollowing, { passive: true });
		list.addEventListener("touchmove", stopFollowing, { passive: true });
		list.addEventListener("pointerdown", onPointerDown);
		const onPageScroll = (event: Event) => {
			if (event.target !== list) releaseRoomBelow(list);
		};
		const pageScroll = { capture: true, passive: true };
		window.addEventListener("scroll", onPageScroll, pageScroll);

		let width = list.clientWidth;
		const observer =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(() => {
						if (list.clientWidth === width) return;
						width = list.clientWidth;
						if (followingRef.current) {
							scrollToRow(
								list,
								list.children[activeIndexRef.current],
								"instant",
							);
						}
					});
		observer?.observe(list);
		return () => {
			list.removeEventListener("wheel", stopFollowing);
			list.removeEventListener("touchmove", stopFollowing);
			list.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("scroll", onPageScroll, pageScroll);
			observer?.disconnect();
			holdRef.current?.cancel();
		};
	}, [listRef]);

	const beforeToggle = (button: HTMLElement) => {
		holdInPlace(button, holdRef);
		const list = listRef.current;
		if (!list) return;
		const rows = Array.from(list.children);
		const active = rows[activeIndex];
		let row: Element | undefined;
		if (active && isVisible(list, active)) {
			row = active;
			followingRef.current = true;
		} else if (!followingRef.current) {
			row = rows.find((item) => isVisible(list, item));
		}
		keepRef.current = row ? { row, offset: offsetInList(list, row) } : null;
	};

	return { beforeToggle };
}
