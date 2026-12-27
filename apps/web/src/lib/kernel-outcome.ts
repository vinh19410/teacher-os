import {
	CLASS_ERROR_CODES,
	ENROLLMENT_ERROR_CODES,
	RECORDING_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { toast } from "sonner";
import type { KernelAction } from "./data-actions";
import { isHttpError } from "./kernel-load-state";
import type { KernelCommandResult } from "./repos/kernel";
import {
	WRITE_LOCKED_MESSAGE,
	WRITE_LOCKED_STATUS,
	WRITE_LOCKED_TOAST_ID,
} from "./write-lock";

export type DirectOutcomePlan = {
	toastKind: "success" | "info" | "error" | "warning";
	message: string;
	/** none = settled; check = reconcile after unknown; heal-409 = server state moved on. */
	reconcile: "none" | "check" | "heal-409";
	/** Thông báo mang cùng id thì thay nhau, không chồng lên nhau. */
	toastId?: string;
};

/** Server refused a check-in on a session dated after today (422 `future-session`). */
export const FUTURE_SESSION_MESSAGE = "Chưa tới ngày học — chưa thể điểm danh.";

/** Server refused a write because the class is currently paused (409 `CLASS_PAUSED`). */
export const CLASS_PAUSED_MESSAGE =
	"Lớp đang tạm dừng — mở lại lớp để tiếp tục thao tác này.";

/** Server refused a destructive session op because a live R2 recording exists (409 `RECORDING_LOCKED`). */
export const RECORDING_LOCKED_MESSAGE =
	"Không thể thực hiện vì buổi học hoặc ngày đích đang có video recording còn hạn lưu trữ.";

/** Hóa đơn chưa đánh dấu được vì dữ liệu của nơi này đang chờ đối chiếu (409). */
const ORG_MERGE_UNVERIFIED_CODE = "ORG_MERGE_UNVERIFIED";
const ORG_MERGE_UNVERIFIED_MESSAGE =
	"Chưa đánh dấu đã nhận được vì dữ liệu vừa chuyển nơi đang chờ đối chiếu. Hóa đơn giữ nguyên. Cần ghi tiền đã thu thì dùng nút Thu ở trang Công nợ.";

function hasConflictCode(result: KernelCommandResult, code: string): boolean {
	if (result.kind !== "definite-failure" || result.status !== 409) return false;
	return (
		result.code === code ||
		(isHttpError(result.error) && result.error.code === code)
	);
}

function isClassPaused(result: KernelCommandResult): boolean {
	return hasConflictCode(result, CLASS_ERROR_CODES.CLASS_PAUSED);
}

function isRecordingLocked(result: KernelCommandResult): boolean {
	return hasConflictCode(result, RECORDING_ERROR_CODES.LOCKED);
}

function isFutureSession(result: KernelCommandResult): boolean {
	return (
		result.kind === "definite-failure" &&
		result.status === 422 &&
		result.reason === "future-session"
	);
}

function absenceConflictMessage(reason: string | undefined): string | null {
	switch (reason) {
		case "absence-quota-exceeded":
			return "Học viên đã dùng hết hạn mức 3 buổi vắng dời buổi trong lớp này.";
		case "no-makeup-slot":
			return "Không tìm thấy ngày học bù phù hợp trong 364 ngày tới.";
		case "makeup-touched":
			return "Buổi bù đã được điểm danh hoặc chỉnh sửa nên không thể đổi trạng thái buổi gốc.";
		case "absence-makeup-locked":
			return "Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.";
		default:
			return null;
	}
}

const SET_MISMATCH_ACTIONS = new Set<KernelAction["type"]>([
	"delete-module",
	"delete-lesson",
	"reorder-modules",
	"reorder-lessons",
]);

/**
 * Pure decision table for direct (non-modal) kernel outcomes. 409 on these
 * actions is the server's duplicate-guard (e.g. "lesson is not upcoming"):
 * the write already landed earlier, so it must heal the stale store instead
 * of claiming "not saved". Reorder/delete 409 is set-mismatch — write refused.
 */
export function planDirectOutcome(
	result: KernelCommandResult,
	successText: string,
	actionType?: KernelAction["type"],
): DirectOutcomePlan {
	switch (result.kind) {
		case "refreshed":
			return { toastKind: "success", message: successText, reconcile: "none" };
		case "committed":
			return {
				toastKind: "info",
				message: "Đã lưu trên máy chủ nhưng chưa tải lại được dữ liệu.",
				reconcile: "none",
			};
		case "definite-failure":
			if (result.status === WRITE_LOCKED_STATUS) {
				return {
					toastKind: "error",
					message: WRITE_LOCKED_MESSAGE,
					reconcile: "none",
					toastId: WRITE_LOCKED_TOAST_ID,
				};
			}
			if (isClassPaused(result)) {
				return {
					toastKind: "error",
					message: CLASS_PAUSED_MESSAGE,
					reconcile: "heal-409",
				};
			}
			if (isRecordingLocked(result)) {
				return {
					toastKind: "error",
					message: RECORDING_LOCKED_MESSAGE,
					reconcile: "heal-409",
				};
			}
			if (hasConflictCode(result, ORG_MERGE_UNVERIFIED_CODE)) {
				// Bị từ chối từ đầu, không phải đã ghi từ trước, nên không có gì để tải lại.
				return {
					toastKind: "error",
					message: result.reason || ORG_MERGE_UNVERIFIED_MESSAGE,
					reconcile: "none",
				};
			}
			if (isFutureSession(result)) {
				// The tab's idea of "today" disagreed with the server's — resync.
				return {
					toastKind: "error",
					message: FUTURE_SESSION_MESSAGE,
					reconcile: "check",
				};
			}
			{
				const absMsg = absenceConflictMessage(result.reason);
				if (absMsg) {
					return {
						toastKind: "error",
						message: absMsg,
						reconcile: result.status === 409 ? "heal-409" : "none",
					};
				}
			}
			if (result.status === 403) {
				return {
					toastKind: "error",
					message: "Bạn không có quyền thực hiện thao tác này.",
					reconcile: "check",
				};
			}
			if (result.status === 409) {
				if (hasConflictCode(result, ENROLLMENT_ERROR_CODES.ALREADY_REMOVED)) {
					return {
						toastKind: "info",
						message:
							"Học viên đã bị xóa khỏi lớp trước đó — đang tải lại danh sách.",
						reconcile: "heal-409",
					};
				}
				if (hasConflictCode(result, ENROLLMENT_ERROR_CODES.STATUS_CHANGED)) {
					return {
						toastKind: "info",
						message: "Trạng thái ghi danh vừa thay đổi — đang tải lại dữ liệu.",
						reconcile: "heal-409",
					};
				}
				if (actionType && SET_MISMATCH_ACTIONS.has(actionType)) {
					return {
						toastKind: "info",
						message: "Thứ tự đã đổi — đang tải lại, hãy thao tác lại.",
						reconcile: "heal-409",
					};
				}
				return {
					toastKind: "info",
					message:
						"Dữ liệu đã được cập nhật trước đó — đang tải lại trạng thái mới nhất.",
					reconcile: "heal-409",
				};
			}
			return {
				toastKind: "error",
				message: "Không lưu được — dữ liệu chưa được ghi lên máy chủ.",
				reconcile: "none",
			};
		case "outcome-unknown":
			return {
				toastKind: "warning",
				message:
					"Không xác định được kết quả — có thể đã lưu. Đang tải lại để kiểm tra…",
				reconcile: "check",
			};
	}
}

/**
 * Visible outcome channel for direct (non-modal) kernel actions. The caller
 * owns pending state; this maps the discriminated result to a truthful toast
 * and reconciles the snapshot after an outcome-unknown or a 409 heal.
 */
export async function reportDirectOutcome(
	result: KernelCommandResult,
	successText: string,
	refresh: () => Promise<boolean>,
	actionType?: KernelAction["type"],
): Promise<void> {
	const plan = planDirectOutcome(result, successText, actionType);
	if (plan.toastId) toast[plan.toastKind](plan.message, { id: plan.toastId });
	else toast[plan.toastKind](plan.message);
	if (plan.reconcile === "none") return;
	if (await refresh()) {
		if (plan.toastKind !== "error") {
			toast.info("Đã tải lại dữ liệu mới nhất — hãy kiểm tra lại.");
		}
	} else {
		toast.error(
			"Không tải lại được dữ liệu — kiểm tra kết nối rồi kiểm tra lại.",
		);
	}
}

/**
 * Route-owned single-toast copy for occurrence actions (#98 Phase 4). The
 * caller passes the server result verbatim; counts come ONLY from the
 * `{updated, skipped}` payload (N2) — never from client snapshots. The new
 * 409 reasons get guidance instead of the generic heal-409 copy (N5):
 * `use-occurrence-endpoint` means nothing changed and the user aimed the
 * write at the wrong surface — point them at the ĐIỀU CHỈNH BUỔI flow.
 */
export function occurrenceSummary(
	result: KernelCommandResult,
	successText: string,
): { kind: "success" | "info" | "error"; message: string } {
	if (result.kind === "refreshed" || result.kind === "committed") {
		const updated = result.updated ?? 0;
		const skipped = result.skipped ?? 0;
		const total = updated + skipped;
		const suffix =
			skipped > 0 && total > 0
				? ` (${updated}/${total} học viên — ${skipped} đã chốt trước đó)`
				: "";
		const prefix =
			result.kind === "committed"
				? `${successText} Đã lưu nhưng chưa tải lại được dữ liệu.`
				: successText;
		return { kind: "success", message: `${prefix}${suffix}` };
	}
	if (result.kind === "definite-failure") {
		if (result.status === WRITE_LOCKED_STATUS) {
			return { kind: "error", message: WRITE_LOCKED_MESSAGE };
		}
		if (isClassPaused(result)) {
			return { kind: "error", message: CLASS_PAUSED_MESSAGE };
		}
		if (isRecordingLocked(result)) {
			return { kind: "error", message: RECORDING_LOCKED_MESSAGE };
		}
		if (isFutureSession(result)) {
			return { kind: "error", message: FUTURE_SESSION_MESSAGE };
		}
		{
			const absMsg = absenceConflictMessage(result.reason);
			if (absMsg) {
				return { kind: "error", message: absMsg };
			}
		}
		if (result.status === 409) {
			switch (result.reason) {
				case "use-occurrence-endpoint":
					return {
						kind: "info",
						message:
							"Bước này đổi thứ/buổi theo từng học viên — hãy dùng nút Điều chỉnh buổi.",
					};
				case "date-occupied":
					return {
						kind: "error",
						message: "Ngày đích đã có buổi khác — chọn ngày khác rồi lưu lại.",
					};
				default:
					break;
			}
		}
		if (result.status === 404) {
			return { kind: "info", message: "Buổi không còn tồn tại — đã tải lại." };
		}
		return {
			kind: "error",
			message: "Không lưu được — dữ liệu chưa được ghi lên máy chủ.",
		};
	}
	return {
		kind: "info",
		message:
			"Không xác định được kết quả — có thể đã lưu. Đang tải lại để kiểm tra…",
	};
}
