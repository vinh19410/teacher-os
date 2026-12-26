/**
 * Chữ mô tả việc tạo lại phòng Zoom theo đúng những phòng máy chủ được phép
 * đóng cho từng vai trò: chủ trung tâm chỉ đóng phòng của các buổi học trong
 * trung tâm mình, giáo viên đứng lớp chỉ đóng phòng của đúng buổi đó, các vai
 * trò còn lại đóng mọi phòng trên tài khoản Zoom dùng chung.
 */
export interface SessionZoomResetCopy {
	buttonTitle: string;
	question: string;
	effect: string;
}

export interface QuickZoomCopy {
	description: string;
	warning: string;
}

const POOL_SESSION_COPY: SessionZoomResetCopy = {
	buttonTitle:
		"Kết thúc mọi phòng Zoom đang chạy và tạo lại link mới cho buổi học này",
	question: "Kết thúc mọi phòng Zoom đang chạy và tạo lại link mới?",
	effect:
		"Hệ thống sẽ đóng toàn bộ phòng Zoom đang hoạt động, tạo phòng mới cho buổi học này và sao chép link mới.",
};

const ORG_SESSION_COPY: SessionZoomResetCopy = {
	buttonTitle:
		"Kết thúc các phòng Zoom của trung tâm đang chạy và tạo lại link mới cho buổi học này",
	question:
		"Kết thúc các phòng Zoom của trung tâm đang chạy và tạo lại link mới?",
	effect:
		"Hệ thống sẽ đóng phòng Zoom đang chạy của mọi buổi học trong trung tâm, tạo phòng mới cho buổi học này và sao chép link mới.",
};

const OWN_SESSION_COPY: SessionZoomResetCopy = {
	buttonTitle:
		"Kết thúc phòng Zoom của buổi học này nếu đang chạy và tạo lại link mới",
	question: "Kết thúc phòng Zoom của buổi học này và tạo lại link mới?",
	effect:
		"Hệ thống sẽ đóng phòng Zoom của buổi học này nếu đang chạy, tạo phòng mới và sao chép link mới. Phòng của các buổi khác không bị ảnh hưởng.",
};

export function sessionZoomResetCopy(
	role: string | undefined,
): SessionZoomResetCopy {
	if (role === "class_teacher") return OWN_SESSION_COPY;
	return role === "owner" ? ORG_SESSION_COPY : POOL_SESSION_COPY;
}

export function quickZoomCopy(role: string | undefined): QuickZoomCopy {
	return role === "owner"
		? {
				description:
					"Kết thúc các phòng Zoom của trung tâm đang chạy và tạo ngay phòng mới.",
				warning:
					"Thao tác này sẽ kết thúc ngay phòng Zoom đang diễn ra của mọi buổi học trong trung tâm (kể cả lớp khác nếu đang học), sau đó tạo phòng mới và sao chép link.",
			}
		: {
				description:
					"Kết thúc toàn bộ phòng Zoom đang chạy và tạo ngay phòng mới.",
				warning:
					"Thao tác này sẽ kết thúc ngay toàn bộ phòng Zoom đang diễn ra trên tài khoản Zoom (kể cả lớp khác nếu đang học), sau đó tạo phòng mới và sao chép link.",
			};
}

/** Câu báo còn phòng đang chạy mà người bấm không được phép đóng. */
export function outOfScopeLiveHint(count: number | undefined): string | null {
	return count && count > 0
		? `Còn ${count} phòng Zoom khác đang chạy ngoài phạm vi của bạn nên không bị đóng.`
		: null;
}
