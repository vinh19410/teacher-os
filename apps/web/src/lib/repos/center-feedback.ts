import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import type { CenterPlatformFormListResponse } from "@teacher-os/api/center-feedback-contracts";
import type { AdminFeedbackFormDetail } from "@teacher-os/api/feedback-contracts";
import { ADMIN_FEEDBACK_KEY } from "@teacher-os/ui/components/feedback/feedback-api";
import type { FeedbackClient } from "@teacher-os/ui/components/feedback/feedback-client";
import { centerAccessMessage } from "@/lib/center-access-message";
import { HttpError } from "@/lib/kernel-load-state";
import { NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { getAppQueryClient } from "@/lib/query-client";
import { getApiBaseUrl } from "./api-base-url";
import { parseErrorOptions } from "./kernel";

/** `HttpError` để phiên hết hạn được xử lý chung, kèm câu máy chủ viết cho người dùng. */
class CenterFeedbackError extends HttpError {
	readonly serverMessage?: string;
	constructor(
		status: number,
		options: ConstructorParameters<typeof HttpError>[2],
	) {
		super(
			status,
			`Máy chủ chưa xử lý được yêu cầu (lỗi ${status}). Vui lòng thử lại.`,
			options,
		);
		this.name = "CenterFeedbackError";
		// Lỗi 5xx không có mã chỉ mang câu tiếng Anh chung, không giải thích gì.
		if (status >= 500 && !options?.code) return;
		// Quyền chủ trung tâm có câu riêng trong hợp đồng; mã khác dùng câu của máy chủ.
		this.serverMessage =
			centerAccessMessage(options?.code) ??
			// Máy chủ dùng chung câu với nền tảng, nơi biểu mẫu được gọi là "form" và
			// trung tâm là "tổ chức".
			options?.reason
				?.replace(/ \(active\)/g, "")
				.replace(/tổ chức( hợp lệ)? của (quy tắc\/)?form/g, "trung tâm của bạn")
				.replace(/tổ chức/g, "trung tâm")
				.replace(/\bForm\b/g, "Biểu mẫu")
				.replace(/\bform\b/g, "biểu mẫu");
	}
}

const SEND_PATH = "/triggers/manual";

/** Lượt xem trước khi gửi cũng là POST nhưng không ghi gì. */
function isPreview(init: RequestInit): boolean {
	if (typeof init.body !== "string") return false;
	return (JSON.parse(init.body) as { dryRun?: unknown }).dryRun === true;
}

/**
 * Câu trả lời của một lượt ghi bị mất: máy chủ có thể đã ghi xong, nên không
 * được nói là chưa gửi hay chưa lưu.
 */
function lostWriteError(path: string, cause?: unknown): Error {
	const queryClient = getAppQueryClient();
	// Trang mở lần sau đọc lại từ máy chủ. Không nạp lại trang đang mở: mất mạng
	// thì phần đang sửa sẽ bị thay bằng thông báo lỗi.
	void queryClient.invalidateQueries({
		queryKey: ADMIN_FEEDBACK_KEY,
		refetchType: "none",
	});
	if (path !== SEND_PATH) {
		return new Error(
			"Chưa nhận được trả lời của máy chủ nên chưa rõ thay đổi đã được lưu hay chưa. Kiểm tra mạng rồi tải lại trang để xem.",
			{ cause },
		);
	}
	// Lịch sử gửi là nơi người dùng được chỉ tới, nên phải là số liệu mới.
	for (const list of ["batches", "dispatches"]) {
		void queryClient.invalidateQueries({
			queryKey: [...ADMIN_FEEDBACK_KEY, list],
		});
	}
	return new Error(
		"Chưa nhận được trả lời của máy chủ nên chưa rõ khảo sát đã được gửi hay chưa. Hãy xem mục “Gửi thủ công & Lịch sử” của biểu mẫu trước khi gửi lại.",
		{ cause },
	);
}

export const centerFeedbackClient: FeedbackClient = {
	scope: "center",
	request: async <T>(path: string, init: RequestInit = {}) => {
		const isWrite = (init.method ?? "GET") !== "GET" && !isPreview(init);
		try {
			const res = await fetch(`${getApiBaseUrl()}/api/center-feedback${path}`, {
				...init,
				credentials: "include",
			});
			if (!res.ok) {
				throw new CenterFeedbackError(res.status, await parseErrorOptions(res));
			}
			return (await res.json()) as T;
		} catch (error) {
			if (init.signal?.aborted) throw error;
			const refused = error instanceof CenterFeedbackError;
			// Máy chủ có giải thích thì đó là câu trả lời thật, kể cả khi là 5xx.
			const answered =
				refused &&
				(error.serverMessage !== undefined ||
					(error.status < 500 && error.status !== 408));
			if (isWrite && !answered) throw lostWriteError(path, error);
			if (refused) throw error;
			throw new Error(NETWORK_ERROR_MESSAGE, { cause: error });
		}
	},
};

/** Biểu mẫu dùng chung của nền tảng mà trung tâm sao chép về được. */
export function platformFormsQueryOptions() {
	return queryOptions({
		queryKey: [...ADMIN_FEEDBACK_KEY, "platform-forms"] as const,
		queryFn: () =>
			centerFeedbackClient.request<CenterPlatformFormListResponse>(
				"/platform-forms",
			),
		staleTime: 60_000,
	});
}

/** Tạo một biểu mẫu nháp của trung tâm từ biểu mẫu của nền tảng. */
export function useCopyPlatformForm() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (formId: string) =>
			centerFeedbackClient.request<{ form: AdminFeedbackFormDetail }>(
				`/platform-forms/${encodeURIComponent(formId)}/copy`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: "{}",
				},
			),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: ADMIN_FEEDBACK_KEY }),
	});
}
