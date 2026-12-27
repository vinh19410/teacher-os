import type { OrgMergeState } from "@teacher-os/api/org-merge-contracts";
import { type FocusEvent, useLayoutEffect, useRef } from "react";

/** Tiêu điểm đang nằm ở đâu; `batchId` là `null` khi không rõ về lần gộp nào. */
interface Place {
	batchId: string | null;
}

/**
 * Danh sách tự đọc lại, nên khung hay hộp thoại đang đọc có thể biến mất vì người khác
 * vừa làm bước tiếp theo. Khi đó tiêu điểm bàn phím rơi ra ngoài trang mà không ai nói
 * gì; ở đây nhận ra lúc đó để báo và đưa nó về.
 */
export function useKeptFocus({
	merges,
	placeOf,
	onLost,
}: {
	merges: readonly OrgMergeState[];
	/** `null` khi phần tử không thuộc khung nào phụ thuộc vào trạng thái. */
	placeOf: (element: Element) => Place | null;
	onLost: (place: Place) => void;
}) {
	const held = useRef<{ element: Element; place: Place } | null>(null);
	const read = useRef(merges);
	useLayoutEffect(() => {
		if (read.current === merges) return;
		read.current = merges;
		const lost = held.current;
		if (
			!lost ||
			lost.element.isConnected ||
			(document.activeElement ?? document.body) !== document.body
		) {
			return;
		}
		held.current = null;
		onLost(lost.place);
	});
	return {
		onFocusCapture: ({ target }: FocusEvent<HTMLElement>) => {
			const place = placeOf(target);
			held.current = place && { element: target, place };
		},
		onBlurCapture: ({ target }: FocusEvent<HTMLElement>) => {
			// Chuyển sang cửa sổ khác cũng là một lần rời đi, nhưng phần tử vẫn giữ tiêu điểm.
			if (document.activeElement !== target) held.current = null;
		},
	};
}
