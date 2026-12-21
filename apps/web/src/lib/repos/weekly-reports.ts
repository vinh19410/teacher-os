import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
	WEEKLY_REPORT_ERROR_CODES,
	type WeeklyReportBatchMeta,
	type WeeklyReportConfigResponse,
	type WeeklyReportConfigUpdateInput,
	type WeeklyReportPreviewResponse,
	type WeeklyReportRunStatus,
	type WeeklyReportRunsResponse,
	type WeeklyReportTriggerSource,
} from "@teacher-os/api/weekly-student-report-contracts";
import { HttpError, isHttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export interface WeeklyReportPreviewParams {
	weekStart?: string;
	includeHtml?: boolean;
}

export interface WeeklyReportRunsParams {
	page?: number;
	status?: WeeklyReportRunStatus;
	triggerSource?: WeeklyReportTriggerSource;
}

export interface WeeklyReportSendNowInput {
	weekStart?: string;
	deliveryMode?: "digest";
}

export interface WeeklyReportSendNowResponse {
	runId: string;
	status: WeeklyReportRunStatus;
	recipientEmail: string;
	studentCount: number;
	attentionCount: number;
	batchCount: number;
	batchesSent: number;
	lastError?: string | null;
	batches?: WeeklyReportBatchMeta[];
	queued: boolean;
	httpStatus: 200 | 202;
}

export interface WeeklyReportRetryRunResponse {
	runId: string;
	status: WeeklyReportRunStatus;
	recipientEmail: string;
	retryCount: number;
	retryEpoch: number;
	batchCount: number;
	batchesSent: number;
	lastError?: string | null;
	batches?: WeeklyReportBatchMeta[];
	queued: boolean;
	httpStatus: 200 | 202;
}

export const weeklyReportBaseQueryKey = ["kernel", "weekly-reports"] as const;

export const weeklyReportConfigQueryKey = [
	...weeklyReportBaseQueryKey,
	"config",
] as const;

export const weeklyReportPreviewBaseQueryKey = [
	...weeklyReportBaseQueryKey,
	"preview",
] as const;

export const weeklyReportPreviewQueryKey = (
	params?: WeeklyReportPreviewParams,
) =>
	[
		...weeklyReportPreviewBaseQueryKey,
		{
			weekStart: params?.weekStart?.trim() || null,
			includeHtml: Boolean(params?.includeHtml),
		},
	] as const;

export const weeklyReportRunsAllQueryKey = [
	...weeklyReportBaseQueryKey,
	"runs",
] as const;

export const weeklyReportRunsQueryKey = (params?: WeeklyReportRunsParams) =>
	[
		...weeklyReportRunsAllQueryKey,
		{
			page:
				typeof params?.page === "number" && params.page >= 2 ? params.page : 1,
			status: params?.status ?? null,
			triggerSource: params?.triggerSource ?? null,
		},
	] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePositiveInt(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return Math.ceil(value);
	}
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number.parseInt(value, 10);
		if (Number.isFinite(parsed) && parsed > 0) return parsed;
	}
	return undefined;
}

async function throwWeeklyReportHttpError(
	res: Response,
	fallbackMessage: string,
): Promise<never> {
	let serverError: string | undefined;
	let code: string | undefined;
	let retryAfterSeconds: number | undefined;

	try {
		const payload: unknown = await res.json();
		if (isRecord(payload)) {
			if (typeof payload.error === "string" && payload.error.trim() !== "") {
				serverError = payload.error.trim();
			}
			if (typeof payload.code === "string" && payload.code.trim() !== "") {
				code = payload.code.trim();
			}
			retryAfterSeconds = parsePositiveInt(payload.retryAfterSec);
		}
	} catch {
		// Non-JSON error bodies fall back to HTTP status + Retry-After header.
	}

	if (retryAfterSeconds === undefined) {
		retryAfterSeconds = parsePositiveInt(res.headers.get("Retry-After"));
	}

	throw new HttpError(res.status, serverError || fallbackMessage, {
		code,
		retryAfterSeconds,
	});
}

export function formatWeeklyReportApiError(
	error: unknown,
	fallback: string,
): string {
	if (!isHttpError(error)) return fallback;

	switch (error.status) {
		case 401:
			return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
		case 403:
			return "Bạn không có quyền thực hiện thao tác này.";
		case 409:
			if (
				error.code === WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS ||
				error.code === WEEKLY_REPORT_ERROR_CODES.RUN_IN_PROGRESS
			) {
				return "Một lượt gửi báo cáo tuần khác đang được xử lý.";
			}
			if (error.code === WEEKLY_REPORT_ERROR_CODES.RUN_NOT_RETRYABLE) {
				return "Lượt gửi này không thể gửi lại.";
			}
			return error.message || fallback;
		case 422:
			if (error.code === WEEKLY_REPORT_ERROR_CODES.RECIPIENT_REQUIRED) {
				return "Cần nhập email nhận báo cáo hợp lệ trước khi thực hiện.";
			}
			if (error.code === WEEKLY_REPORT_ERROR_CODES.NO_ACTIVE_STUDENTS) {
				return "Chưa có học viên đang học để gửi báo cáo tuần.";
			}
			if (error.code === WEEKLY_REPORT_ERROR_CODES.RUN_NOT_RETRYABLE) {
				return "Không thể gửi lại báo cáo đã quá 30 ngày.";
			}
			return error.message || fallback;
		case 429:
			if (error.code === WEEKLY_REPORT_ERROR_CODES.RETRY_LIMIT_REACHED) {
				return "Đã đạt giới hạn 5 lần gửi lại cho lượt báo cáo này.";
			}
			if (error.code === WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN) {
				return error.retryAfterSeconds
					? `Vui lòng đợi ${error.retryAfterSeconds} giây trước khi gửi lại báo cáo.`
					: "Vui lòng đợi ít phút trước khi gửi lại báo cáo.";
			}
			return error.retryAfterSeconds
				? `Vui lòng đợi ${error.retryAfterSeconds} giây rồi thử lại.`
				: error.message || fallback;
		case 503:
			return "Hệ thống gửi email chưa sẵn sàng. Vui lòng thử lại sau.";
		default:
			return fallback;
	}
}

function assertConfigShape(data: unknown): WeeklyReportConfigResponse {
	if (
		!isRecord(data) ||
		typeof data.enabled !== "boolean" ||
		typeof data.sendHourVn !== "number" ||
		typeof data.canManage !== "boolean"
	) {
		throw new Error("Dữ liệu cấu hình báo cáo tuần không đúng định dạng.");
	}
	return data as unknown as WeeklyReportConfigResponse;
}

function assertPreviewShape(data: unknown): WeeklyReportPreviewResponse {
	if (
		!isRecord(data) ||
		!isRecord(data.window) ||
		!isRecord(data.summary) ||
		!Array.isArray(data.students)
	) {
		throw new Error("Dữ liệu xem trước báo cáo tuần không đúng định dạng.");
	}
	return data as unknown as WeeklyReportPreviewResponse;
}

function assertRunsShape(data: unknown): WeeklyReportRunsResponse {
	if (
		!isRecord(data) ||
		!Array.isArray(data.rows) ||
		typeof data.total !== "number" ||
		typeof data.page !== "number"
	) {
		throw new Error("Dữ liệu lịch sử báo cáo tuần không đúng định dạng.");
	}
	return data as unknown as WeeklyReportRunsResponse;
}

function assertSendNowShape(
	data: unknown,
	status: number,
): WeeklyReportSendNowResponse {
	if (
		!isRecord(data) ||
		typeof data.runId !== "string" ||
		typeof data.status !== "string"
	) {
		throw new Error("Phản hồi gửi báo cáo tuần không đúng định dạng.");
	}
	const httpStatus: 200 | 202 = status === 202 ? 202 : 200;
	return {
		...(data as unknown as Omit<
			WeeklyReportSendNowResponse,
			"queued" | "httpStatus"
		>),
		queued: httpStatus === 202,
		httpStatus,
	};
}

function assertRetryShape(
	data: unknown,
	status: number,
): WeeklyReportRetryRunResponse {
	if (
		!isRecord(data) ||
		typeof data.runId !== "string" ||
		typeof data.status !== "string"
	) {
		throw new Error("Phản hồi gửi lại báo cáo tuần không đúng định dạng.");
	}
	const httpStatus: 200 | 202 = status === 202 ? 202 : 200;
	return {
		...(data as unknown as Omit<
			WeeklyReportRetryRunResponse,
			"queued" | "httpStatus"
		>),
		queued: httpStatus === 202,
		httpStatus,
	};
}

export async function getWeeklyReportConfig(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<WeeklyReportConfigResponse> {
	const res = await fetch(`${baseUrl}/api/weekly-reports/config`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không tải được cấu hình báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertConfigShape(await res.json());
}

export async function updateWeeklyReportConfig(
	input: WeeklyReportConfigUpdateInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<WeeklyReportConfigResponse> {
	const res = await fetch(`${baseUrl}/api/weekly-reports/config`, {
		method: "PUT",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không lưu được cấu hình báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertConfigShape(await res.json());
}

export async function getWeeklyReportPreview(
	params?: WeeklyReportPreviewParams,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<WeeklyReportPreviewResponse> {
	const search = new URLSearchParams();
	const weekStart = params?.weekStart?.trim();
	if (weekStart) search.set("weekStart", weekStart);
	if (params?.includeHtml) search.set("includeHtml", "1");
	const qs = search.toString();
	const res = await fetch(
		`${baseUrl}/api/weekly-reports/preview${qs ? `?${qs}` : ""}`,
		{
			credentials: "include",
			signal,
		},
	);
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không tải được dữ liệu xem trước báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertPreviewShape(await res.json());
}

export async function sendWeeklyReportNow(
	body?: WeeklyReportSendNowInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<WeeklyReportSendNowResponse> {
	const payload = body ? body : {};
	const res = await fetch(`${baseUrl}/api/weekly-reports/send-now`, {
		method: "POST",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không gửi được báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertSendNowShape(await res.json(), res.status);
}

export async function getWeeklyReportRuns(
	params?: WeeklyReportRunsParams,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<WeeklyReportRunsResponse> {
	const search = new URLSearchParams();
	if (typeof params?.page === "number" && params.page >= 2) {
		search.set("page", String(params.page));
	}
	if (params?.status) search.set("status", params.status);
	if (params?.triggerSource) search.set("triggerSource", params.triggerSource);
	const qs = search.toString();
	const res = await fetch(
		`${baseUrl}/api/weekly-reports/runs${qs ? `?${qs}` : ""}`,
		{
			credentials: "include",
			signal,
		},
	);
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không tải được lịch sử gửi báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertRunsShape(await res.json());
}

export async function retryWeeklyReportRun(
	runId: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<WeeklyReportRetryRunResponse> {
	const res = await fetch(
		`${baseUrl}/api/weekly-reports/runs/${encodeURIComponent(runId)}/retry`,
		{
			method: "POST",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	if (!res.ok) {
		await throwWeeklyReportHttpError(
			res,
			`Không gửi lại được báo cáo tuần (HTTP ${res.status}).`,
		);
	}
	return assertRetryShape(await res.json(), res.status);
}

export function weeklyReportConfigQueryOptions(options?: {
	enabled?: boolean;
	baseUrl?: string;
}) {
	return queryOptions({
		queryKey: weeklyReportConfigQueryKey,
		queryFn: ({ signal }) => getWeeklyReportConfig(options?.baseUrl, signal),
		staleTime: 30_000,
		enabled: options?.enabled ?? true,
	});
}

export function weeklyReportPreviewQueryOptions(
	params?: WeeklyReportPreviewParams,
	options?: { enabled?: boolean; baseUrl?: string },
) {
	return queryOptions({
		queryKey: weeklyReportPreviewQueryKey(params),
		queryFn: ({ signal }) =>
			getWeeklyReportPreview(params, options?.baseUrl, signal),
		staleTime: 30_000,
		enabled: options?.enabled ?? true,
	});
}

export function weeklyReportRunsQueryOptions(
	params?: WeeklyReportRunsParams,
	options?: { enabled?: boolean; baseUrl?: string },
) {
	return queryOptions({
		queryKey: weeklyReportRunsQueryKey(params),
		queryFn: ({ signal }) =>
			getWeeklyReportRuns(params, options?.baseUrl, signal),
		staleTime: 10_000,
		placeholderData: keepPreviousData,
		enabled: options?.enabled ?? true,
	});
}
