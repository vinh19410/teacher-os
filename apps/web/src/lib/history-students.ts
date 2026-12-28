/**
 * Hồ sơ chỉ giữ lịch sử của học viên đã sang nơi khác. `studentById` vẫn trả tên của
 * họ cho hóa đơn, điểm danh và bài cũ, nên mọi danh sách, ô chọn hay phép đếm đi từ
 * mã học viên phải tự bỏ các mã này ra.
 */
export function historyStudentIds(source: {
	historyStudents?: ReadonlyArray<{ id: string }>;
}): ReadonlySet<string> {
	return new Set((source.historyStudents ?? []).map(({ id }) => id));
}
