import { queryOptions } from "@tanstack/react-query";
import {
	type DailyAttendanceResponse,
	dailyAttendanceResponseSchema,
	type OverdueAttendanceResponse,
	overdueAttendanceResponseSchema,
	type SessionAttendanceSave,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

/** Prefix cha dùng chung cho cả daily và overdue attendance để DataProvider invalidate một lần. */
export const attendanceBaseQueryKey = ["kernel", "attendance"] as const;

export const dailyAttendanceBaseQueryKey = [
	...attendanceBaseQueryKey,
	"daily",
] as const;

export const dailyAttendanceQueryKey = (date: string) =>
	[...dailyAttendanceBaseQueryKey, date] as const;

export const overdueAttendanceBaseQueryKey = [
	...attendanceBaseQueryKey,
	"overdue",
] as const;

export const overdueAttendanceQueryKey = (todayISO: string) =>
	[...overdueAttendanceBaseQueryKey, todayISO] as const;

export class DailyAttendanceApiError extends HttpError {
	readonly reason?: string;
	readonly missing?: string[];

	constructor(
		status: number,
		message: string,
		opts: { reason?: string; code?: string; missing?: string[] } = {},
	) {
		super(status, message, { reason: opts.reason, code: opts.code });
		this.name = "DailyAttendanceApiError";
		this.reason = opts.reason;
		this.missing = opts.missing;
	}
}

async function throwAttendanceHttpError(
	res: Response,
	action: string,
): Promise<never> {
	let reason: string | undefined;
	let code: string | undefined;
	let missing: string[] | undefined;
	try {
		const body = (await res.json()) as {
			reason?: unknown;
			error?: unknown;
			code?: unknown;
			missing?: unknown;
		};
		if (typeof body?.reason === "string") {
			reason = body.reason;
		} else if (typeof body?.error === "string") {
			reason = body.error;
		}
		if (typeof body?.code === "string") {
			code = body.code;
		}
		if (Array.isArray(body?.missing)) {
			missing = body.missing.filter((x): x is string => typeof x === "string");
		}
	} catch {
		// Non-JSON error body
	}
	throw new DailyAttendanceApiError(
		res.status,
		`Failed to ${action}: ${res.status}`,
		{ reason, code, missing },
	);
}

export async function fetchDailyAttendance(
	date: string,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<DailyAttendanceResponse> {
	const res = await fetch(
		`${baseUrl}/api/attendance/daily?date=${encodeURIComponent(date)}&v=2`,
		{
			credentials: "include",
			signal,
		},
	);
	if (!res.ok) {
		await throwAttendanceHttpError(res, "load daily attendance");
	}
	return dailyAttendanceResponseSchema.parse(await res.json());
}

export function dailyAttendanceQuery(
	date: string,
	baseUrl: string = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: dailyAttendanceQueryKey(date),
		queryFn: ({ signal }) => fetchDailyAttendance(date, baseUrl, signal),
	});
}

export async function fetchOverdueAttendance(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<OverdueAttendanceResponse> {
	const res = await fetch(`${baseUrl}/api/attendance/overdue?v=2`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		await throwAttendanceHttpError(res, "load overdue attendance");
	}
	return overdueAttendanceResponseSchema.parse(await res.json());
}

export function overdueAttendanceQuery(
	todayISO: string,
	baseUrl: string = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: overdueAttendanceQueryKey(todayISO),
		queryFn: ({ signal }) => fetchOverdueAttendance(baseUrl, signal),
	});
}

export async function saveSessionAttendance(
	classId: string,
	date: string,
	entries: SessionAttendanceSave["entries"],
	baseUrl: string = getApiBaseUrl(),
): Promise<{
	updated: number;
	recorded: boolean;
	makeupDatesByLessonId?: Record<string, string | null>;
}> {
	const res = await fetch(
		`${baseUrl}/api/classes/${encodeURIComponent(classId)}/sessions/${encodeURIComponent(date)}/attendance?v=2`,
		{
			method: "PUT",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ entries }),
		},
	);
	if (!res.ok) {
		await throwAttendanceHttpError(res, "save session attendance");
	}
	return (await res.json()) as {
		updated: number;
		recorded: boolean;
		makeupDatesByLessonId?: Record<string, string | null>;
	};
}
