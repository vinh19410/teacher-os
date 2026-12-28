/**
 * Đưa tiêu điểm về tiêu đề trang khi nút vừa dùng đã biến mất, để người dùng bàn
 * phím và trình đọc màn hình không bị ném về đầu tài liệu.
 */
export function focusPageHeading(): void {
	const heading = document.querySelector<HTMLElement>("h1");
	if (!heading) return;
	heading.tabIndex = -1;
	heading.classList.add("outline-none");
	heading.focus();
}
