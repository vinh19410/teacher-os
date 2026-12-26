import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import { SectionLabel } from "@/components/ui/section-label";

/** Ghi chú của lớp. Bản nháp do trang lớp giữ để đổi tab không mất chữ đang gõ. */
export function ClassNotesCard({
	value,
	onChange,
	onSave,
	saving,
	disabled,
}: {
	value: string;
	onChange: (value: string) => void;
	onSave: () => void;
	saving: boolean;
	disabled: boolean;
}) {
	return (
		<Card variant="white">
			<SectionLabel>Ghi chú lớp</SectionLabel>
			<Textarea
				value={value}
				onChange={(e) => onChange(e.target.value)}
				className="min-h-30"
			/>
			<Button
				variant="secondary"
				size="sm"
				className="mt-3"
				disabled={disabled || saving}
				onClick={onSave}
			>
				{saving ? "Đang lưu…" : "Lưu ghi chú"}
			</Button>
		</Card>
	);
}
