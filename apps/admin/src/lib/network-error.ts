import { isHttpError } from "@/lib/query-client";

export const NETWORK_ERROR_MESSAGE =
	"Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";

/**
 * Yêu cầu không nhận được câu trả lời nào. Cố ý không phải `HttpError`: khu Trung tâm
 * coi `HttpError` là câu trả lời thật của máy chủ, còn lỗi này thì chưa rõ kết quả.
 */
export class NetworkError extends Error {
	constructor(cause: unknown) {
		super(NETWORK_ERROR_MESSAGE, { cause });
		this.name = "NetworkError";
	}
}

/** `HttpError` mã 0 là cách các hàm gọi riêng của thư viện đề báo mất mạng. */
export function isNetworkError(error: unknown): boolean {
	return (
		error instanceof NetworkError || (isHttpError(error) && error.status === 0)
	);
}
