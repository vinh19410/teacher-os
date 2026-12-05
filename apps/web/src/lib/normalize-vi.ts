/**
 * Chuẩn hóa chuỗi tiếng Việt bỏ dấu và chữ thường để so khớp tìm kiếm 2 chiều.
 */
export function normalizeVi(s: string): string {
	return s
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "D")
		.toLowerCase();
}
