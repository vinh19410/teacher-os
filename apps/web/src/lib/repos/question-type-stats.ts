import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
	type QuestionTypeStatsQuery,
	type QuestionTypeStatsResponse,
	questionTypeStatsResponseSchema,
} from "@teacher-os/api/question-type-stats-contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const questionTypeStatsBaseQueryKey = [
	"kernel",
	"analytics",
	"question-types",
] as const;

export const questionTypeStatsQueryKey = (
	params: Partial<QuestionTypeStatsQuery>,
) =>
	[
		...questionTypeStatsBaseQueryKey,
		{
			studentId: params.studentId?.trim() || null,
			classId: params.classId?.trim() || null,
			skill: params.skill ?? "all",
			mode: params.mode ?? "all",
			period: params.period ?? "30d",
			sortBy: params.sortBy ?? "incorrect_desc",
		},
	] as const;

export function buildQuestionTypeStatsSearchString(
	params: Partial<QuestionTypeStatsQuery>,
): string {
	const search = new URLSearchParams();
	const studentId = params.studentId?.trim();
	const classId = params.classId?.trim();
	if (studentId) search.set("studentId", studentId);
	if (classId) search.set("classId", classId);
	if (params.skill && params.skill !== "all") {
		search.set("skill", params.skill);
	}
	if (params.mode && params.mode !== "all") {
		search.set("mode", params.mode);
	}
	if (params.period && params.period !== "30d") {
		search.set("period", params.period);
	}
	if (params.sortBy && params.sortBy !== "incorrect_desc") {
		search.set("sortBy", params.sortBy);
	}
	const qs = search.toString();
	return qs ? `?${qs}` : "";
}

export async function fetchQuestionTypeStats(
	params: Partial<QuestionTypeStatsQuery>,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<QuestionTypeStatsResponse> {
	const qs = buildQuestionTypeStatsSearchString(params);
	const res = await fetch(`${baseUrl}/api/analytics/question-types${qs}`, {
		credentials: "include",
		signal,
	});
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to load question-type stats: ${res.status}`,
		);
	}
	return questionTypeStatsResponseSchema.parse(await res.json());
}

export function questionTypeStatsQueryOptions(
	params: Partial<QuestionTypeStatsQuery>,
	options?: { enabled?: boolean; baseUrl?: string },
) {
	return queryOptions({
		queryKey: questionTypeStatsQueryKey(params),
		queryFn: ({ signal }) =>
			fetchQuestionTypeStats(params, options?.baseUrl, signal),
		// Ghi đè mặc định `staleTime: Number.POSITIVE_INFINITY` của query-client.ts
		staleTime: 60_000,
		placeholderData: keepPreviousData,
		enabled: options?.enabled ?? true,
	});
}
