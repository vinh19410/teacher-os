import {
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	type StaffInvitationAcceptResponse,
	type StaffInvitationErrorCode,
	type StaffInvitationLookupResponse,
	staffInvitationAcceptResponseSchema,
	staffInvitationLookupResponseSchema,
} from "@teacher-os/api/center-contracts";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import { env } from "@teacher-os/env/web";
import type { z } from "zod";
import { getServerUrl } from "@/lib/auth-client";

const UNREACHABLE_MESSAGE =
	"Chưa kết nối được tới hệ thống. Vui lòng kiểm tra mạng rồi thử lại.";

/** Máy chủ khóa ghi khi dữ liệu của tài khoản đang được chuyển trung tâm. */
const WRITE_LOCKED_STATUS = 423;
const WRITE_LOCKED_MESSAGE =
	"Tài khoản của bạn đang được chuyển nên tạm thời chưa nhận được lời mời. Vui lòng thử lại sau ít phút.";

const MAINTENANCE_MESSAGE =
	"Hệ thống đang bảo trì nên tạm thời chưa nhận được lời mời. Vui lòng thử lại sau.";

/** Quá thời gian này coi như mất mạng, để nút đang khóa được mở lại. */
const REQUEST_TIMEOUT_MS = 20_000;

/** Lỗi khi gọi API lời mời. Không bao giờ mang theo token. */
export class StaffInvitationRequestError extends Error {
	/** `null` khi không có mã: mất mạng, lỗi máy chủ, phản hồi lạ. */
	readonly code: StaffInvitationErrorCode | null;
	/** Số giây cần chờ khi bị giới hạn tần suất. */
	readonly retryAfterSeconds: number | null;

	constructor(
		code: StaffInvitationErrorCode | null = null,
		retryAfterSeconds: number | null = null,
		fallbackMessage = UNREACHABLE_MESSAGE,
	) {
		super(code ? STAFF_INVITATION_ERROR_MESSAGES[code] : fallbackMessage);
		this.name = "StaffInvitationRequestError";
		this.code = code;
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

function fallbackMessageOf(status: number, body: unknown): string {
	if (status === WRITE_LOCKED_STATUS) return WRITE_LOCKED_MESSAGE;
	return body &&
		typeof body === "object" &&
		"code" in body &&
		body.code === MAINTENANCE_CODE
		? MAINTENANCE_MESSAGE
		: UNREACHABLE_MESSAGE;
}

function errorCodeOf(body: unknown): StaffInvitationErrorCode | null {
	if (!body || typeof body !== "object" || !("code" in body)) return null;
	return (
		Object.values(STAFF_INVITATION_ERROR_CODES).find(
			(code) => code === body.code,
		) ?? null
	);
}

async function post<T>(
	action: "lookup" | "accept",
	token: string,
	schema: z.ZodType<T>,
): Promise<T> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetch(
			`${getServerUrl(env.VITE_SERVER_URL)}/api/staff-invitations/${action}`,
			{
				method: "POST",
				credentials: "include",
				cache: "no-store",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ token }),
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			},
		);
		body = await response.json();
	} catch {
		throw new StaffInvitationRequestError();
	}
	if (!response.ok) {
		const seconds = Number(response.headers.get("Retry-After"));
		throw new StaffInvitationRequestError(
			errorCodeOf(body),
			seconds > 0 ? seconds : null,
			fallbackMessageOf(response.status, body),
		);
	}
	const parsed = schema.safeParse(body);
	if (!parsed.success) throw new StaffInvitationRequestError();
	return parsed.data;
}

export function lookupStaffInvitation(
	token: string,
): Promise<StaffInvitationLookupResponse> {
	return post("lookup", token, staffInvitationLookupResponseSchema);
}

export function acceptStaffInvitation(
	token: string,
): Promise<StaffInvitationAcceptResponse> {
	return post("accept", token, staffInvitationAcceptResponseSchema);
}
