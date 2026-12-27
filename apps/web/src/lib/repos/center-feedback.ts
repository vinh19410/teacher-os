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
		// Quyền chủ trung tâm có câu riêng trong hợp đồng; mã khác dùng câu của máy chủ.
		this.serverMessage =
			centerAccessMessage(options?.code) ??
			// Máy chủ dùng chung câu với nền tảng, nơi biểu mẫu được gọi là "form".
			options?.reason
				?.replace(/\bForm\b/g, "Biểu mẫu")
				.replace(/\bform\b/g, "biểu mẫu");
	}
}

export const centerFeedbackClient: FeedbackClient = {
	scope: "center",
	request: async <T>(path: string, init?: RequestInit) => {
		let res: Response;
		try {
			res = await fetch(`${getApiBaseUrl()}/api/center-feedback${path}`, {
				...init,
				credentials: "include",
			});
		} catch (error) {
			if (init?.signal?.aborted) throw error;
			throw new Error(
				"Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.",
				{ cause: error },
			);
		}
		if (!res.ok) {
			throw new CenterFeedbackError(res.status, await parseErrorOptions(res));
		}
		return (await res.json()) as T;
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
