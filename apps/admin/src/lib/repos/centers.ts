import { queryOptions } from "@tanstack/react-query";
import type {
	AdminCenterCreateInput,
	AdminCenterListResponse,
	AdminCenterMemberListResponse,
	AdminCenterResponse,
	AdminCenterUpdateInput,
	AdminMemberRestoreResponse,
	AdminMemberSuspendInput,
	AdminMemberSuspendResponse,
	AdminStaffInvitationListResponse,
	AdminStaffInvitationResponse,
	StaffInvitationCreateInput,
} from "@teacher-os/api/center-contracts";
import { apiJson } from "@/lib/api";

const BASE_PATH = "/api/admin/centers";

/**
 * Tiền tố chung của danh sách trung tâm, thành viên và lời mời. Một thao tác
 * thường đổi cả ba (nhận, ngưng hay thu hồi đều đổi số đếm) nên luôn làm mới cùng lúc.
 */
export const CENTERS_QUERY_KEY = ["admin", "centers"] as const;

function centerPath(orgId: string, ...rest: string[]): string {
	return [BASE_PATH, ...[orgId, ...rest].map(encodeURIComponent)].join("/");
}

/** Máy chủ từ chối mọi lượt ghi không khai báo JSON, kể cả khi không có dữ liệu. */
function writeJson<T>(
	method: "POST" | "PATCH",
	path: string,
	body: object = {},
): Promise<T> {
	return apiJson<T>(path, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

export function centersQueryOptions() {
	return queryOptions({
		queryKey: [...CENTERS_QUERY_KEY, "list"],
		queryFn: () => apiJson<AdminCenterListResponse>(BASE_PATH),
	});
}

export function centerMembersQueryOptions(orgId: string) {
	return queryOptions({
		queryKey: [...CENTERS_QUERY_KEY, orgId, "members"],
		queryFn: () =>
			apiJson<AdminCenterMemberListResponse>(centerPath(orgId, "members")),
	});
}

export function centerInvitationsQueryOptions(orgId: string) {
	return queryOptions({
		queryKey: [...CENTERS_QUERY_KEY, orgId, "invitations"],
		queryFn: () =>
			apiJson<AdminStaffInvitationListResponse>(
				centerPath(orgId, "invitations"),
			),
	});
}

export function createCenter(
	input: AdminCenterCreateInput,
): Promise<AdminCenterResponse> {
	return writeJson("POST", BASE_PATH, input);
}

export function updateCenter(
	orgId: string,
	input: AdminCenterUpdateInput,
): Promise<AdminCenterResponse> {
	return writeJson("PATCH", centerPath(orgId), input);
}

export function suspendMember(
	orgId: string,
	membershipId: string,
	input: AdminMemberSuspendInput,
): Promise<AdminMemberSuspendResponse> {
	return writeJson(
		"POST",
		centerPath(orgId, "members", membershipId, "suspend"),
		input,
	);
}

export function restoreMember(
	orgId: string,
	suspensionId: string,
): Promise<AdminMemberRestoreResponse> {
	return writeJson(
		"POST",
		centerPath(orgId, "suspensions", suspensionId, "restore"),
	);
}

export function inviteStaff(
	orgId: string,
	input: StaffInvitationCreateInput,
): Promise<AdminStaffInvitationResponse> {
	return writeJson("POST", centerPath(orgId, "invitations"), input);
}

export function resendStaffInvitation(
	orgId: string,
	invitationId: string,
): Promise<AdminStaffInvitationResponse> {
	return writeJson(
		"POST",
		centerPath(orgId, "invitations", invitationId, "resend"),
	);
}

export function revokeStaffInvitation(
	orgId: string,
	invitationId: string,
): Promise<AdminStaffInvitationResponse> {
	return writeJson(
		"POST",
		centerPath(orgId, "invitations", invitationId, "revoke"),
	);
}
