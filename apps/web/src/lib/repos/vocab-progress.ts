import { queryOptions } from "@tanstack/react-query";
import {
	type VocabProgressOverviewResponse,
	vocabProgressOverviewResponseSchema,
} from "@teacher-os/api/contracts";
import { UNASSIGNED_CLASS_SCOPE } from "@/components/vocab/vocab-progress-helpers";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const vocabProgressBaseQueryKey = [
	"kernel",
	"vocab",
	"progress",
	"overview",
] as const;

export const vocabProgressOverviewQueryKey = (scopeId: string) =>
	[...vocabProgressBaseQueryKey, scopeId] as const;

export async function fetchVocabProgressOverview(
	scopeId: string,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<VocabProgressOverviewResponse> {
	const query =
		scopeId === UNASSIGNED_CLASS_SCOPE
			? "scope=unassigned"
			: `classId=${encodeURIComponent(scopeId)}`;
	const res = await fetch(
		`${baseUrl}/api/kernel/vocab/progress/overview?${query}`,
		{
			credentials: "include",
			signal,
		},
	);
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to load vocab progress overview: ${res.status}`,
		);
	}
	return vocabProgressOverviewResponseSchema.parse(await res.json());
}

export function vocabProgressOverviewQueryOptions(
	scopeId: string,
	baseUrl: string = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: vocabProgressOverviewQueryKey(scopeId),
		queryFn: ({ signal }) =>
			fetchVocabProgressOverview(scopeId, baseUrl, signal),
		enabled: scopeId.length > 0,
		// Đảm bảo dữ liệu luôn tươi khi chuyển tab sau khi thu hồi gợi ý hoặc cập nhật bộ từ.
		staleTime: 0,
	});
}
