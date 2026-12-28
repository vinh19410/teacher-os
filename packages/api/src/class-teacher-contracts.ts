import { z } from "zod";

/*
 * Phân công giáo viên đứng lớp, dành cho chủ trung tâm:
 *
 * - `GET /api/class-teachers` → `CenterClassTeachersResponse`
 * - `PATCH /api/classes/:id/teachers` với `ClassTeachersUpdateInput`
 *   → `ClassTeachersUpdateResponse`
 */

/** Trần mỗi danh sách trong một lần gửi. */
export const CLASS_TEACHERS_PER_REQUEST_MAX = 50;

const userIdsSchema = z
	.array(z.string().trim().min(1).max(128))
	.max(CLASS_TEACHERS_PER_REQUEST_MAX)
	.default([]);

/**
 * Phần thay đổi so với hiện tại, không phải danh sách đầy đủ: hai người cùng sửa
 * một lớp thì không xóa mất phần của nhau. Gửi lại cùng nội dung cho cùng kết quả.
 */
export const classTeachersUpdateSchema = z
	.object({ assign: userIdsSchema, unassign: userIdsSchema })
	.strict()
	.superRefine(({ assign, unassign }, ctx) => {
		if (assign.length + unassign.length === 0) {
			ctx.addIssue({
				code: "custom",
				message: "Cần chọn ít nhất một giáo viên để gán hoặc gỡ.",
			});
		}
		if (assign.some((id) => unassign.includes(id))) {
			ctx.addIssue({
				code: "custom",
				message: "Không thể vừa gán vừa gỡ cùng một giáo viên.",
			});
		}
	});
export type ClassTeachersUpdateInput = z.input<
	typeof classTeachersUpdateSchema
>;

export interface CenterTeacherRow {
	userId: string;
	name: string;
	email: string;
	image: string | null;
	joinedAt: string;
	/**
	 * Đang bị ngưng: không vào được trung tâm và không gán thêm được. Các lớp cũ
	 * vẫn ghi trong `classIds` và có hiệu lực lại khi người này được khôi phục.
	 */
	suspended: boolean;
	classIds: string[];
}

export interface ClassStaffing {
	classId: string;
	className: string;
	classStatus: string;
	/** Giáo viên đang hoạt động, theo thứ tự được gán. Rỗng: chưa ai đứng lớp. */
	teacherIds: string[];
	/**
	 * Bài Writing/Speaking của lớp đã nộp mà chưa chấm. Bài thuộc về lớp: gỡ giáo
	 * viên không làm mất bài, chủ trung tâm chấm tiếp được.
	 */
	pendingGradingCount: number;
}

export interface CenterClassTeachersResponse {
	teachers: CenterTeacherRow[];
	classes: ClassStaffing[];
}

export interface ClassTeachersUpdateResponse {
	class: ClassStaffing;
}

export const CLASS_TEACHER_ERROR_CODES = {
	CLASS_NOT_FOUND: "CLASS_TEACHERS_CLASS_NOT_FOUND",
	TEACHER_NOT_FOUND: "CLASS_TEACHERS_TEACHER_NOT_FOUND",
	TEACHER_SUSPENDED: "CLASS_TEACHERS_TEACHER_SUSPENDED",
	INVALID_BODY: "CLASS_TEACHERS_INVALID_BODY",
} as const;
export type ClassTeacherErrorCode =
	(typeof CLASS_TEACHER_ERROR_CODES)[keyof typeof CLASS_TEACHER_ERROR_CODES];

export const CLASS_TEACHER_ERROR_MESSAGES: Record<
	ClassTeacherErrorCode,
	string
> = {
	CLASS_TEACHERS_CLASS_NOT_FOUND: "Không tìm thấy lớp học.",
	CLASS_TEACHERS_TEACHER_NOT_FOUND:
		"Có người được chọn không phải giáo viên của trung tâm. Hãy tải lại trang.",
	CLASS_TEACHERS_TEACHER_SUSPENDED:
		"Có giáo viên được chọn đang bị tạm ngưng nên chưa gán vào lớp được.",
	CLASS_TEACHERS_INVALID_BODY: "Dữ liệu gửi lên không hợp lệ.",
};

/** Phần thân lỗi; `userIds` là những người khiến yêu cầu bị từ chối. */
export interface ClassTeacherErrorResponse {
	error: string;
	code: ClassTeacherErrorCode;
	userIds?: string[];
}
