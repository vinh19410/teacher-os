import { queryOptions } from "@tanstack/react-query";
import type {
	AdminMaintenanceResponse,
	MaintenanceWindow,
} from "@teacher-os/api/maintenance-contracts";
import { apiJson } from "@/lib/api";

const PATH = "/api/admin/maintenance";

export const MAINTENANCE_QUERY_KEY = ["admin", "maintenance"] as const;

export function maintenanceQueryOptions() {
	return queryOptions({
		queryKey: MAINTENANCE_QUERY_KEY,
		queryFn: () => apiJson<AdminMaintenanceResponse>(PATH),
		// Người khác có thể vừa đổi; màn này luôn phải nói đúng trạng thái thật.
		staleTime: 0,
		refetchOnWindowFocus: "always",
	});
}

function send(path: string, method: string, body: unknown) {
	return apiJson<AdminMaintenanceResponse>(path, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

export const enableMaintenance = (hours: MaintenanceWindow) =>
	send(PATH, "PUT", hours);

export const updateMaintenanceHours = (hours: MaintenanceWindow) =>
	send(PATH, "PATCH", hours);

export const disableMaintenance = () => send(`${PATH}/disable`, "POST", {});
