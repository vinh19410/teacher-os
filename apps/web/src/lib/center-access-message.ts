import {
	CENTER_ACCESS_ERROR_MESSAGES,
	type CenterAccessErrorCode,
} from "@teacher-os/api/center-contracts";
import { CLASS_SCOPE_FORBIDDEN_CODE } from "@teacher-os/api/contracts";

/**
 * Câu giải thích khi việc của chủ trung tâm bị từ chối. Người vừa được đổi thành
 * giáo viên đứng lớp bị chặn sớm hơn, với mã của phạm vi lớp.
 */
export function centerAccessMessage(
	code: string | undefined,
): string | undefined {
	return CENTER_ACCESS_ERROR_MESSAGES[
		(code === CLASS_SCOPE_FORBIDDEN_CODE
			? "CENTER_OWNER_ONLY"
			: code) as CenterAccessErrorCode
	];
}
