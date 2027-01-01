/**
 * Thẻ nhắc ở trang tổng quan nhờ popup host (nằm ở layout `_auth`) mở lại khảo sát.
 * Chỉ là tín hiệu tức thời: host chưa được phép hiện popup thì yêu cầu bị bỏ,
 * không để dành rồi bật bất ngờ ở trang khác.
 */
const listeners = new Set<() => void>();

export function requestFeedbackReopen(): void {
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeFeedbackReopen(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
