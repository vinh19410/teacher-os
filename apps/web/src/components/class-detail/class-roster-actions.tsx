import { Button } from "@/components/ui/button";
import { fmtVND } from "@/lib/mock-data";

/** Hàng học phí và thao tác phía trên danh sách học viên của lớp. */
export function ClassRosterActions({
	tuitionFee,
	onAddStudent,
	onEditFee,
}: {
	tuitionFee: number | null;
	/** Bỏ trống khi lớp tạm dừng hoặc nút thêm đã nằm ở tiêu đề trang. */
	onAddStudent?: () => void;
	onEditFee: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3">
			<p className="text-muted-foreground text-sm">
				Học phí: {tuitionFee ? `${fmtVND(tuitionFee)} / học viên` : "—"}
			</p>
			<div className="flex gap-2">
				{onAddStudent && (
					<Button variant="outline" size="sm" onClick={onAddStudent}>
						+ Thêm học viên vào lớp
					</Button>
				)}
				<Button variant="outline" size="sm" onClick={onEditFee}>
					Sửa
				</Button>
			</div>
		</div>
	);
}
