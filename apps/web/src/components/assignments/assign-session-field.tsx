import { inputCls } from "@/components/ui/field";
import type { AssignSessionOption } from "@/lib/assign-sessions";
import { cn } from "@/lib/cn";
import { fmtExamOpening } from "@/lib/exam-lock";

/** Ô chọn buổi để gắn bài, kèm lời nhắc khi buổi đó là buổi thi chưa bắt đầu. */
export function AssignSessionField({
	sessions,
	value,
	opensAt,
	disabled = false,
	onChange,
}: {
	sessions: readonly AssignSessionOption[];
	value: string;
	/** Mốc đề tự mở; null khi học viên thấy đề ngay. */
	opensAt: string | null;
	disabled?: boolean;
	onChange: (dateISO: string) => void;
}) {
	if (sessions.length === 0) return null;
	return (
		<div className="flex flex-col gap-1.5">
			<label
				htmlFor="assignment-session-select"
				className="font-medium text-foreground text-xs"
			>
				Gắn với buổi học (không bắt buộc)
			</label>
			<select
				id="assignment-session-select"
				value={value}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value)}
				aria-describedby={opensAt ? "assignment-exam-lock-note" : undefined}
				className={cn(inputCls, "bg-background")}
			>
				<option value="">Không gắn buổi cụ thể (chỉ hiện ở mục Bài tập)</option>
				{sessions.map((s) => (
					<option key={s.dateISO} value={s.dateISO}>
						{s.label}
					</option>
				))}
			</select>
			{opensAt && (
				<p
					id="assignment-exam-lock-note"
					data-testid="assign-exam-lock-note"
					className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-foreground text-xs leading-relaxed"
				>
					{`Đây là buổi thi. Đề được giữ kín và tự mở lúc ${fmtExamOpening(opensAt)}; học viên cũng nhận thông báo lúc đó. Giao xong bạn vẫn có thể bấm “Mở sớm”.`}
				</p>
			)}
		</div>
	);
}
