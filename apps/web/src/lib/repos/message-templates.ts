import { queryOptions } from "@tanstack/react-query";
import type {
	MessageTemplateCreateInput,
	MessageTemplateDto,
	MessageTemplateErrorCode,
	MessageTemplateListResponse,
	MessageTemplateResetDefaultsInput,
	MessageTemplateResetResponse,
	MessageTemplateUpdateInput,
} from "@teacher-os/api/message-template-contracts";
import { HttpError, isHttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const messageTemplatesQueryKey = [
	"kernel",
	"message-templates",
] as const;

const MESSAGE_TEMPLATE_ERROR_FALLBACKS: Record<
	MessageTemplateErrorCode,
	string
> = {
	MESSAGE_TEMPLATE_FORBIDDEN:
		"Bạn không có quyền truy cập hoặc chỉnh sửa mẫu tin nhắn này.",
	MESSAGE_TEMPLATE_NOT_FOUND: "Mẫu tin nhắn không tồn tại hoặc đã bị xóa.",
};

interface ApiErrorPayload {
	error?: unknown;
	code?: unknown;
	message?: unknown;
}

async function toTemplateHttpError(
	res: Response,
	fallbackMessage: string,
): Promise<HttpError> {
	let code: string | undefined;
	let message: string | undefined;
	try {
		const body = (await res.json()) as ApiErrorPayload;
		if (typeof body?.code === "string" && body.code.trim()) {
			code = body.code.trim();
		} else if (typeof body?.error === "string" && body.error.trim()) {
			code = body.error.trim();
		}
		if (typeof body?.message === "string" && body.message.trim()) {
			message = body.message.trim();
		}
	} catch {
		// Response body không phải JSON — giữ nguyên fallbackMessage.
	}
	const mappedByCode =
		code && code in MESSAGE_TEMPLATE_ERROR_FALLBACKS
			? MESSAGE_TEMPLATE_ERROR_FALLBACKS[code as MessageTemplateErrorCode]
			: undefined;
	return new HttpError(res.status, message ?? mappedByCode ?? fallbackMessage, {
		code,
		reason: message ?? mappedByCode,
	});
}

export function messageTemplateErrorMessage(
	error: unknown,
	fallback: string,
): string {
	if (isHttpError(error)) {
		if (error.reason && error.reason.trim().length > 0) {
			return error.reason;
		}
		if (error.code && error.code in MESSAGE_TEMPLATE_ERROR_FALLBACKS) {
			return MESSAGE_TEMPLATE_ERROR_FALLBACKS[
				error.code as MessageTemplateErrorCode
			];
		}
	}
	return fallback;
}

export async function fetchMessageTemplates(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<MessageTemplateListResponse> {
	const res = await fetch(`${baseUrl}/api/message-templates`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không tải được mẫu tin nhắn (${res.status}).`,
		);
	}
	return (await res.json()) as MessageTemplateListResponse;
}

export function messageTemplatesQueryOptions(
	baseUrl: string = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: messageTemplatesQueryKey,
		queryFn: ({ signal }) => fetchMessageTemplates(baseUrl, signal),
		staleTime: 60_000,
	});
}

export async function createMessageTemplate(
	input: MessageTemplateCreateInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<{ template: MessageTemplateDto }> {
	const res = await fetch(`${baseUrl}/api/message-templates`, {
		method: "POST",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không tạo được mẫu tin nhắn (${res.status}).`,
		);
	}
	return (await res.json()) as { template: MessageTemplateDto };
}

export async function updateMessageTemplate(
	id: string,
	input: MessageTemplateUpdateInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<{ template: MessageTemplateDto }> {
	const res = await fetch(
		`${baseUrl}/api/message-templates/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
	);
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không cập nhật được mẫu tin nhắn (${res.status}).`,
		);
	}
	return (await res.json()) as { template: MessageTemplateDto };
}

export async function duplicateMessageTemplate(
	id: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<{ template: MessageTemplateDto }> {
	const res = await fetch(
		`${baseUrl}/api/message-templates/${encodeURIComponent(id)}/duplicate`,
		{
			method: "POST",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không nhân bản được mẫu tin nhắn (${res.status}).`,
		);
	}
	return (await res.json()) as { template: MessageTemplateDto };
}

export async function deleteMessageTemplate(
	id: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<{ deleted: true }> {
	const res = await fetch(
		`${baseUrl}/api/message-templates/${encodeURIComponent(id)}`,
		{
			method: "DELETE",
			credentials: "include",
		},
	);
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không xóa được mẫu tin nhắn (${res.status}).`,
		);
	}
	return (await res.json()) as { deleted: true };
}

export async function resetDefaultMessageTemplates(
	input: Partial<MessageTemplateResetDefaultsInput> = {},
	baseUrl: string = getApiBaseUrl(),
): Promise<MessageTemplateResetResponse> {
	const res = await fetch(`${baseUrl}/api/message-templates/reset-defaults`, {
		method: "POST",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		throw await toTemplateHttpError(
			res,
			`Không khôi phục được mẫu mặc định (${res.status}).`,
		);
	}
	return (await res.json()) as MessageTemplateResetResponse;
}
