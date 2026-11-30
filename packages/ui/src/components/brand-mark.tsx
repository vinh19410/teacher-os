import { cn } from "../lib/utils";

/**
 * Logo monogram "M" của Cô Mỹ Dạy Tiếng Anh: hai trang sách mở tạo thành chữ M
 * cùng nét bút đỏ của giáo viên. Nét mực dùng `currentColor` để tự đổi theo
 * light/dark; đỏ son là màu thương hiệu cố định (hex SVG logo được DESIGN.md cho phép).
 * Bản gốc: plans/reports/logo-261130-co-my-monogram/c-trang-sach.svg.
 */
export function BrandMark({ className }: { className?: string }) {
	return (
		<svg
			viewBox="0 0 64 64"
			aria-hidden="true"
			focusable="false"
			className={cn("size-8 shrink-0", className)}
		>
			<path
				d="M10 48V16c9 0 17 3 22 12 5-9 13-12 22-12v32"
				fill="none"
				stroke="currentColor"
				strokeWidth="7"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<path
				d="M32 28v20"
				stroke="currentColor"
				strokeWidth="7"
				strokeLinecap="round"
			/>
			<path
				d="M12 55c13 3.5 27 3.5 40 0"
				fill="none"
				stroke="#D23B2A"
				strokeWidth="4.5"
				strokeLinecap="round"
			/>
		</svg>
	);
}
