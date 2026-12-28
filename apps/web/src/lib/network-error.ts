export const NETWORK_ERROR_MESSAGE =
	"Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";

/** `fetch` ném `TypeError` khi không tới được máy chủ, kèm câu tiếng Anh của trình duyệt. */
export function isNetworkError(error: unknown): boolean {
	return error instanceof TypeError;
}
