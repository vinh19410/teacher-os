import type { StudentClassDetail } from "@teacher-os/api/contracts";
import { formatSchedule } from "@teacher-os/api/format-schedule";
import {
	CalendarDays,
	GraduationCap,
	type LucideIcon,
	MapPin,
	UserRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatVietnamFullDate } from "@/lib/vietnam-display-date";

function InfoItem({
	icon: Icon,
	label,
	children,
}: {
	icon: LucideIcon;
	label: string;
	children: ReactNode;
}) {
	return (
		<div className="min-w-0">
			<dt className="flex items-center gap-1.5 text-muted-foreground text-xs">
				<Icon aria-hidden="true" className="size-3.5 shrink-0" />
				{label}
			</dt>
			<dd className="mt-1 truncate font-medium text-foreground">{children}</dd>
		</div>
	);
}

/**
 * Thẻ thông tin lớp theo design v2 (`StudentClass.tsx`): lưới `<dl>` 2→4 cột
 * gồm tối đa 4 mục (Lịch, Hình thức, Giáo viên, Khai giảng); bỏ `Khoá` và
 * `Số buổi đã học` vì đã hiển thị tại `JourneySummitCard` và vòng `RingStat`.
 * Chỉ hiển thị các trường có dữ liệu thật từ server; riêng ô Giáo viên luôn
 * hiện để báo trạng thái khi lớp chưa gán giáo viên.
 */
export function ClassInfoCard({ detail }: { detail: StudentClassDetail }) {
	const cls = detail.class;
	const teacher = cls.teacher;

	return (
		<section
			aria-label="Thông tin lớp học"
			className="mb-6 rounded-xl border bg-card text-card-foreground shadow-sm"
		>
			<dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-6 md:grid-cols-4">
				{cls.schedule.trim() !== "" && (
					<InfoItem icon={CalendarDays} label="Lịch">
						{formatSchedule(cls.schedule)}
					</InfoItem>
				)}
				{cls.mode.trim() !== "" && (
					<InfoItem icon={MapPin} label="Hình thức">
						{cls.mode}
					</InfoItem>
				)}
				<InfoItem icon={UserRound} label="Giáo viên">
					{teacher ? (
						<span className="block break-words">{teacher.name}</span>
					) : (
						<span className="font-normal text-muted-foreground text-sm">
							Chưa có thông tin giáo viên.
						</span>
					)}
				</InfoItem>
				{cls.startDate.trim() !== "" && (
					<InfoItem icon={GraduationCap} label="Khai giảng">
						{formatVietnamFullDate(cls.startDate)}
					</InfoItem>
				)}
			</dl>
		</section>
	);
}
