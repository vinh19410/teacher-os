import { queryOptions } from "@tanstack/react-query";
import type { AssignmentPromptUsage } from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export async function fetchPromptUsage(
	promptId: string,
	signal?: AbortSignal,
	baseUrl: string = getApiBaseUrl(),
): Promise<AssignmentPromptUsage> {
	const res = await fetch(
		`${baseUrl}/api/assignments/prompts/${encodeURIComponent(promptId)}/usage`,
		{ credentials: "include", signal },
	);
	if (!res.ok) {
		throw new HttpError(res.status, `Failed to load usage: ${res.status}`);
	}
	return (await res.json()) as AssignmentPromptUsage;
}

/** Không giữ cache: nơi đang dùng và số bản làm dở phải đúng lúc mở hộp thoại. */
export function promptUsageQueryOptions(promptId: string) {
	return queryOptions({
		queryKey: ["assignment-prompt-usage", promptId] as const,
		queryFn: ({ signal }) => fetchPromptUsage(promptId, signal),
		staleTime: 0,
		gcTime: 0,
	});
}
