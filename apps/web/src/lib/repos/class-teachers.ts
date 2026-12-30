import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import {
	type CenterClassTeachersResponse,
	type CenterTeacherRow,
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHER_ERROR_MESSAGES,
	type ClassStaffing,
	type ClassTeacherErrorCode,
	type ClassTeachersUpdateInput,
	type ClassTeachersUpdateResponse,
} from "@teacher-os/api/class-teacher-contracts";
import { centerAccessMessage } from "@/lib/center-access-message";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";
import { parseErrorOptions } from "./kernel";

export const classTeachersQueryKey = ["kernel", "class-teachers"] as const;

/** Lỗi gán giáo viên, kèm những người khiến máy chủ từ chối cả yêu cầu. */
export class ClassTeachersError extends HttpError {
	readonly userIds: readonly string[];
	constructor(
		status: number,
		options: ConstructorParameters<typeof HttpError>[2],
		userIds: readonly string[],
	) {
		super(status, `Class teachers request failed: ${status}`, options);
		this.name = "ClassTeachersError";
		this.userIds = userIds;
	}
}

async function toError(res: Response): Promise<ClassTeachersError> {
	const [options, body] = await Promise.all([
		parseErrorOptions(res.clone()),
		res.json().catch(() => null) as Promise<{ userIds?: unknown } | null>,
	]);
	const userIds = Array.isArray(body?.userIds)
		? body.userIds.filter((id): id is string => typeof id === "string")
		: [];
	return new ClassTeachersError(res.status, options, userIds);
}

export function classTeachersQueryOptions(baseUrl = getApiBaseUrl()) {
	return queryOptions({
		queryKey: classTeachersQueryKey,
		queryFn: async ({ signal }): Promise<CenterClassTeachersResponse> => {
			const res = await fetch(`${baseUrl}/api/class-teachers`, {
				credentials: "include",
				signal,
			});
			if (!res.ok) throw await toError(res);
			return (await res.json()) as CenterClassTeachersResponse;
		},
		// Nhiều thẻ lớp cùng đọc một danh sách; số bài chờ chấm đổi theo ngày học.
		staleTime: 30_000,
	});
}

export async function updateClassTeachers(
	classId: string,
	input: ClassTeachersUpdateInput,
	baseUrl = getApiBaseUrl(),
): Promise<ClassStaffing> {
	const res = await fetch(
		`${baseUrl}/api/classes/${encodeURIComponent(classId)}/teachers`,
		{
			method: "PATCH",
			credentials: "include",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
	if (!res.ok) throw await toError(res);
	return ((await res.json()) as ClassTeachersUpdateResponse).class;
}

/** Gán và gỡ giáo viên của một lớp. Gửi lại cùng thay đổi thì vô hại. */
export function useUpdateClassTeachers() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			classId,
			...input
		}: ClassTeachersUpdateInput & { classId: string }) =>
			updateClassTeachers(classId, input),
		// Nạp lại cả khi lỗi: máy chủ có thể đã ghi mà câu trả lời bị mất.
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: classTeachersQueryKey }),
	});
}

/** Lớp đã bị xóa trong lúc trang hay hộp thoại đang mở. */
export const CLASS_GONE_MESSAGE = "Lớp này không còn nữa.";

export function isClassGoneError(error: unknown): boolean {
	return (
		error instanceof HttpError &&
		error.code === CLASS_TEACHER_ERROR_CODES.CLASS_NOT_FOUND
	);
}

/**
 * Câu báo sau khi lưu, theo danh sách máy chủ vừa trả: người khác có thể đã gỡ
 * giáo viên còn lại, nên không suy từ dữ liệu đang có trên trang.
 */
export function classTeachersSavedMessage(
	saved: ClassStaffing,
	message: string,
): string {
	return saved.teacherIds.length === 0
		? `${message} Lớp ${saved.className} hiện chưa có giáo viên.`
		: message;
}

export function classTeachersErrorMessage(
	error: unknown,
	teachers: readonly CenterTeacherRow[],
	fallback = "Chưa lưu được giáo viên của lớp. Kiểm tra kết nối mạng rồi thử lại.",
): string {
	if (isClassGoneError(error)) return CLASS_GONE_MESSAGE;
	const code = error instanceof HttpError ? error.code : undefined;
	const message =
		code &&
		(CLASS_TEACHER_ERROR_MESSAGES[code as ClassTeacherErrorCode] ??
			centerAccessMessage(code));
	if (!message) return fallback;
	const names =
		error instanceof ClassTeachersError
			? teachers
					.filter((teacher) => error.userIds.includes(teacher.userId))
					.map((teacher) => teacher.name)
			: [];
	return names.length > 0 ? `${message} (${names.join(", ")})` : message;
}
