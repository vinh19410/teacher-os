import { createContext, useContext } from "react";

/**
 * Cách một ứng dụng gọi máy chủ khảo sát. Nền tảng quản lý biểu mẫu của mọi
 * trung tâm; chủ trung tâm chỉ có trung tâm của mình, máy chủ lấy từ phiên đăng
 * nhập và từ chối mọi body có `orgId`.
 */
export interface FeedbackClient {
	scope: "platform" | "center";
	/** `path` bắt đầu sau gốc API khảo sát của ứng dụng, ví dụ `/forms`. */
	request: <T>(path: string, init?: RequestInit) => Promise<T>;
}

export const FeedbackClientContext = createContext<FeedbackClient | null>(null);

export function useFeedbackClient(): FeedbackClient {
	const client = useContext(FeedbackClientContext);
	if (!client) {
		throw new Error("useFeedbackClient cần FeedbackClientContext");
	}
	return client;
}

/** Cách gọi biểu mẫu và hộp câu hỏi mà học viên thấy. */
export interface FeedbackWords {
	form: string;
	formCapitalized: string;
	popup: string;
	popupCapitalized: string;
}

const PLATFORM_WORDS: FeedbackWords = {
	form: "form",
	formCapitalized: "Form",
	popup: "popup",
	popupCapitalized: "Popup",
};

/** Chủ trung tâm không làm kỹ thuật, nên không gặp từ tiếng Anh. */
const CENTER_WORDS: FeedbackWords = {
	form: "biểu mẫu",
	formCapitalized: "Biểu mẫu",
	popup: "bảng hỏi",
	popupCapitalized: "Bảng hỏi",
};

export function useFeedbackWords(): FeedbackWords {
	return useFeedbackClient().scope === "center" ? CENTER_WORDS : PLATFORM_WORDS;
}

/** Lỗi HTTP của ứng dụng đang dùng; mỗi ứng dụng có lớp `HttpError` riêng. */
export interface FeedbackRequestError extends Error {
	status: number;
	code?: string;
	/** Câu báo lỗi máy chủ viết cho người dùng. */
	serverMessage?: string;
}

export function isFeedbackRequestError(
	error: unknown,
): error is FeedbackRequestError {
	return (
		error instanceof Error &&
		"status" in error &&
		typeof error.status === "number"
	);
}
