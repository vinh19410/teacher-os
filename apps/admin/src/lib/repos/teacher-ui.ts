import { queryOptions } from "@tanstack/react-query";
import type {
	AdminTeacherUiListResponse,
	AdminTeacherUiRow,
	AdminTeacherUiUpdateInput,
} from "@teacher-os/api/contracts";
import { apiJson } from "@/lib/api";

export const TEACHER_UI_QUERY_KEY = ["admin", "teacher-ui"] as const;

export function teacherUiQueryOptions() {
	return queryOptions({
		queryKey: TEACHER_UI_QUERY_KEY,
		queryFn: () => apiJson<AdminTeacherUiListResponse>("/api/admin/teacher-ui"),
	});
}

export async function updateTeacherUi(
	userId: string,
	input: AdminTeacherUiUpdateInput,
): Promise<{ teacher: AdminTeacherUiRow }> {
	return apiJson<{ teacher: AdminTeacherUiRow }>(
		`/api/admin/teacher-ui/${encodeURIComponent(userId)}`,
		{
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function disableSimpleTeacherUi(): Promise<{ disabled: number }> {
	return apiJson<{ disabled: number }>("/api/admin/teacher-ui/disable-all", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({}),
	});
}
