import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	ASSIGNMENT_TEST_ERROR_CODES,
	CLASS_ASSIGNMENT_ERROR_CODES,
	CLASS_ERROR_CODES,
	CLASS_SCOPE_FORBIDDEN_CODE,
	RECORDING_ERROR_CODES,
	UNREADABLE_TEST_PARTS_CODE,
} from "@teacher-os/api/contracts";
import { useCallback, useState } from "react";
import { CONTENT_FORBIDDEN_MESSAGE } from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import { type HttpError, isHttpError } from "@/lib/kernel-load-state";
import { privatePromptsMessage } from "@/lib/private-parts-error";
import type { KernelAction } from "./data-actions";
import type { KernelCommandResult } from "./repos/kernel";
import { WRITE_LOCKED_CODE, WRITE_LOCKED_MESSAGE } from "./write-lock";

const GENERIC_FAILURE_MESSAGE =
	"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.";

/**
 * Một số lời từ chối 409 không có mã, chỉ có câu tiếng Việt viết cho người dùng. Câu kỹ
 * thuật của máy chủ viết bằng tiếng Anh, không dấu, nên không hiện.
 */
function refusalSentence({ status, code, reason }: HttpError): string | null {
	return status === 409 && !code && reason && /[^ -~]/.test(reason)
		? reason
		: null;
}

/** Dedicated copy for 409 lock rejections: the write was refused because the
 * target is locked, so the generic "try again" message would mislead the
 * teacher about what happened and what to do next. Anything else keeps the
 * generic message. */
export function kernelFailureMessage(error: unknown): string {
	if (!isHttpError(error)) return GENERIC_FAILURE_MESSAGE;
	switch (error.code) {
		case ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED:
			return "Đề đã có học viên làm bài nên không sửa được nội dung. Bạn vẫn có thể đổi tiêu đề, band, nguồn và trạng thái. Muốn đổi nội dung, hãy tạo đề mới.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.WRITING_SECTION_LOCKED:
			return "Đề đã được giao hoặc đang dùng trong bộ đề nên không sửa được phần Writing. Hãy trả phần này về như cũ để lưu các thay đổi khác.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_NOT_DRAFT:
			return "Chỉ có thể xóa bản nháp. Đề đã sẵn sàng không xóa được — dữ liệu đã được tải lại.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED:
			return "Bản nháp đang được dùng trong lớp học, bộ đề thi hoặc Self Study Plan nên không thể xóa. Dữ liệu đã được tải lại.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_INVALID:
			return "Bài thay thế không còn dùng được ở những nơi này. Hãy chọn bài khác.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_LOCKED:
			return "Mọi nơi đang dùng bản nháp đều đã có bài làm của học viên nên không thay được. Dữ liệu đã được tải lại.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_CONFLICT:
			return "Bài thay thế đã có sẵn trong cùng ngày của một Self Study Plan. Hãy chọn bài khác.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_IN_PROGRESS:
			return "Vừa có thêm học viên bắt đầu làm bài. Hãy xem lại số bản làm dở rồi xác nhận lần nữa.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE:
			return "File nghe không hợp lệ hoặc chưa được tải lên thành công. Vui lòng chọn và tải lại file nghe.";
		case ASSIGNMENT_PROMPT_ERROR_CODES.AUDIO_STORAGE_UNAVAILABLE:
			return "Kho lưu trữ file nghe tạm thời chưa sẵn sàng. Vui lòng thử lại sau.";
		case ASSIGNMENT_TEST_ERROR_CODES.PARTS_LOCKED:
			return "Bộ đề đã có học viên làm bài nên không thể thay đổi hoặc gỡ part. Bạn vẫn có thể đổi tên, thời gian và trạng thái bộ đề. Muốn thay đổi đề, hãy tạo bộ đề mới.";
		case CLASS_ERROR_CODES.SCHEDULE_LOCKED:
			return "Lớp đã đến ngày khai giảng hoặc đã có buổi học thực tế nên không sửa được lịch học hoặc số buổi. Dữ liệu lớp đã được tải lại.";
		case CLASS_ERROR_CODES.START_DATE_LOCKED:
			return "Lớp đã bắt đầu học hoặc lịch không hỗ trợ dời tự động nên không sửa được ngày khai giảng. Dữ liệu lớp đã được tải lại.";
		case WRITE_LOCKED_CODE:
			return WRITE_LOCKED_MESSAGE;
		case CLASS_SCOPE_FORBIDDEN_CODE:
			return CONTENT_FORBIDDEN_MESSAGE;
		// Câu của máy chủ đã nêu tên bộ đề và phần phải thay.
		case UNREADABLE_TEST_PARTS_CODE:
			return error.reason ?? CONTENT_FORBIDDEN_MESSAGE;
		case CLASS_ERROR_CODES.CLASS_PAUSED:
			return "Lớp đang tạm dừng — mở lại lớp để tiếp tục thao tác này.";
		case CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS:
			return "Không thể thu hồi vì đã có học viên nộp bài. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND:
			return "Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_IN_TEST:
			return "Bài này là một phần của bộ đề nên chỉ thu hồi được cả bộ. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.TEST_NOT_FOUND:
			return "Bộ đề không còn tồn tại hoặc bạn không mở được. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.TEST_EMPTY:
			return "Bộ đề chưa có phần nào. Hãy gắn đề vào bộ trước khi giao.";
		case RECORDING_ERROR_CODES.LOCKED:
			return "Buổi học đang có video recording còn hạn lưu trữ nên chưa thể đổi lịch học hoặc ngày khai giảng. Dữ liệu lớp đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED:
			return "Lớp đã đạt giới hạn tối đa 200 bài tập. Hãy chọn ít đề hơn hoặc kiểm tra lại danh sách bài đã giao.";
		case CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_READY:
			if (error.parts?.length) {
				return `Chưa giao được vì còn phần là bản nháp: ${error.parts.join(", ")}.`;
			}
			return "Có đề vừa chuyển sang bản nháp nên không thể giao. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID:
			if (error.parts?.length) {
				return `Chưa giao được vì thiếu ngân hàng lựa chọn ở: ${error.parts.join(", ")}. Hãy chỉnh sửa các đề đó trước.`;
			}
			return "Đề đang thiếu hoặc không đủ ngân hàng lựa chọn — hãy mở chỉnh sửa đề trước khi giao.";
		case CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_FOUND:
			return "Có đề đã chọn không còn tồn tại trong ngân hàng. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.INVALID_SESSION:
			return "Buổi học đã chọn không còn khả dụng để gắn bài tập. Dữ liệu đã được tải lại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE:
			return "Chọn hạn nộp từ hôm nay trở đi.";
		case CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME:
			return "Giờ hạn nộp hôm nay phải sau thời điểm hiện tại.";
		case CLASS_ASSIGNMENT_ERROR_CODES.DUE_BEFORE_RELEASE:
			return "Hạn nộp phải sau giờ bắt đầu buổi thi, vì tới lúc đó học viên mới thấy bài. Dữ liệu đã được tải lại.";
		default:
			return (
				privatePromptsMessage(error) ??
				refusalSentence(error) ??
				GENERIC_FAILURE_MESSAGE
			);
	}
}

export type KernelFormNotice =
	| { kind: "committed" } // saved server-side, snapshot refresh failed
	| { kind: "unknown" } // response lost — may or may not be saved
	| { kind: "reconcile-failed" };

/**
 * Shared submit flow for kernel form modals: awaits the discriminated result,
 * keeps the entered input on failure, and exposes the reconcile path for
 * committed/outcome-unknown. `run` and `reconcile` resolve `null`/`false`
 * while a submit is already pending (double-submit guard) and resolve the
 * result / `true` when the caller may close and reset.
 */
export interface KernelFormSubmitState {
	saving: boolean;
	error: string | undefined;
	/** `error` là do máy chủ từ chối cả biểu mẫu, không phải do một ô nhập sai. */
	refused: boolean;
	failureError: HttpError | undefined;
	setError: (error: string | undefined) => void;
	notice: KernelFormNotice | undefined;
	submitBlocked: boolean;
	run: (action: KernelAction) => Promise<KernelCommandResult | null>;
	reconcile: () => Promise<boolean>;
	reset: () => void;
}

export function useKernelFormSubmit(): KernelFormSubmitState {
	const { dispatch, refresh } = useData();
	const [saving, setSaving] = useState(false);
	const [error, setErrorText] = useState<string | undefined>();
	const [refused, setRefused] = useState(false);
	const setError = useCallback((next: string | undefined) => {
		setErrorText(next);
		setRefused(false);
	}, []);
	const [failureError, setFailureError] = useState<HttpError | undefined>();
	const [notice, setNotice] = useState<KernelFormNotice | undefined>();
	// A committed/unknown outcome must not offer a blind replay: the write may
	// already be saved server-side, so only a successful reconcile clears it.
	const submitBlocked = notice !== undefined;

	const run = useCallback(
		async (action: KernelAction): Promise<KernelCommandResult | null> => {
			if (saving || notice !== undefined) return null;
			setSaving(true);
			try {
				const result = await dispatch(action);
				if (result.kind === "refreshed") {
					setError(undefined);
					setFailureError(undefined);
					return result;
				}
				if (result.kind === "definite-failure") {
					const httpErr = isHttpError(result.error) ? result.error : undefined;
					setFailureError(httpErr);
					setError(kernelFailureMessage(result.error));
					setRefused(true);
					if (
						httpErr?.privatePrompts !== undefined ||
						httpErr?.code === CLASS_ERROR_CODES.CLASS_PAUSED ||
						httpErr?.code === CLASS_ERROR_CODES.SCHEDULE_LOCKED ||
						httpErr?.code === CLASS_ERROR_CODES.START_DATE_LOCKED ||
						httpErr?.code === RECORDING_ERROR_CODES.LOCKED ||
						httpErr?.code === ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_NOT_DRAFT ||
						httpErr?.code === ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED ||
						httpErr?.code ===
							ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_INVALID ||
						httpErr?.code ===
							ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_LOCKED ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_IN_TEST ||
						httpErr?.code ===
							CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_READY ||
						httpErr?.code ===
							CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_FOUND ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.INVALID_SESSION ||
						httpErr?.code === CLASS_ASSIGNMENT_ERROR_CODES.DUE_BEFORE_RELEASE
					) {
						void refresh();
					}
					return result;
				}
				setError(undefined);
				setFailureError(undefined);
				setNotice(
					result.kind === "committed"
						? { kind: "committed" }
						: { kind: "unknown" },
				);
				return result;
			} finally {
				setSaving(false);
			}
		},
		[dispatch, refresh, saving, notice, setError],
	);

	const reconcile = useCallback(async (): Promise<boolean> => {
		if (saving) return false;
		setSaving(true);
		try {
			const applied = await refresh();
			if (applied) {
				setNotice(undefined);
				setError(undefined);
				setFailureError(undefined);
				return true;
			}
			setNotice({ kind: "reconcile-failed" });
			return false;
		} finally {
			setSaving(false);
		}
	}, [refresh, saving, setError]);

	/** Clear the submit outcome for a fresh form session. Call when the host
	 * modal re-opens or switches target (mirror the grade-modal reset) so a
	 * stale error/notice from target A never gates target B's submit. */
	const reset = useCallback(() => {
		setError(undefined);
		setFailureError(undefined);
		setNotice(undefined);
	}, [setError]);

	return {
		saving,
		error,
		refused,
		failureError,
		setError,
		notice,
		submitBlocked,
		run,
		reconcile,
		reset,
	};
}
