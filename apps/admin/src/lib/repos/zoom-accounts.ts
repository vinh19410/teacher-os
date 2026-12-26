import { queryOptions } from "@tanstack/react-query";
import type {
	AdminZoomAccountCreateInput,
	AdminZoomAccountListResponse,
	AdminZoomAccountTestResponse,
	AdminZoomAccountUpdateInput,
	AdminZoomAccountView,
} from "@teacher-os/api/contracts";
import { apiJson } from "@/lib/api";

export const ZOOM_ACCOUNTS_QUERY_KEY = ["admin", "zoom", "accounts"] as const;

export function zoomAccountsQueryOptions() {
	return queryOptions({
		queryKey: ZOOM_ACCOUNTS_QUERY_KEY,
		queryFn: () =>
			apiJson<AdminZoomAccountListResponse>("/api/admin/zoom/accounts"),
	});
}

export async function createZoomAccount(
	input: AdminZoomAccountCreateInput,
): Promise<{ account: AdminZoomAccountView }> {
	return apiJson<{ account: AdminZoomAccountView }>(
		"/api/admin/zoom/accounts",
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function updateZoomAccount(
	id: string,
	input: AdminZoomAccountUpdateInput,
): Promise<{ account: AdminZoomAccountView }> {
	return apiJson<{ account: AdminZoomAccountView }>(
		`/api/admin/zoom/accounts/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function testZoomAccount(
	id: string,
): Promise<AdminZoomAccountTestResponse> {
	return apiJson<AdminZoomAccountTestResponse>(
		`/api/admin/zoom/accounts/${encodeURIComponent(id)}/test`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		},
	);
}

export async function deleteZoomAccount(
	id: string,
): Promise<{ deleted: boolean; id: string }> {
	return apiJson<{ deleted: boolean; id: string }>(
		`/api/admin/zoom/accounts/${encodeURIComponent(id)}`,
		{
			method: "DELETE",
		},
	);
}
