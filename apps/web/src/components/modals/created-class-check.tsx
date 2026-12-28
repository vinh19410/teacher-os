import type { KernelClassRow, KernelSnapshot } from "@teacher-os/api/contracts";
import { useEffect, useRef } from "react";
import { fmtDue } from "@/components/assignments/assignment-status";
import { Button } from "@/components/ui/button";
import {
	formatSchedule,
	parseSchedule,
	type StructuredSchedule,
} from "@/lib/format-schedule";
import { CLASS_TYPE_LABELS } from "@/lib/mock-data";

/** Phần đã gửi lên khi tạo lớp, đủ để nhận lại lớp đó trong dữ liệu tải về. */
export interface ClassCreateAttempt {
	name: string;
	type: string;
	level: string;
	skills: readonly string[];
	mode: string;
	templateId: string;
	schedule: StructuredSchedule;
	sessionsTotal: number;
	startDate: string;
	tuitionFee: number | null;
}

const sorted = (values: readonly (string | number)[]) =>
	[...new Set(values)].sort().join();

/** Lớp mang đúng mọi điều vừa gửi và còn mới nguyên. */
function isAsSubmitted(
	cls: KernelClassRow,
	attempt: ClassCreateAttempt,
	snapshot: KernelSnapshot,
): boolean {
	const schedule = parseSchedule(cls.schedule);
	const fromTemplate = attempt.templateId !== "";
	return (
		cls.type === attempt.type &&
		cls.level === attempt.level &&
		sorted(cls.skills) === sorted(attempt.skills) &&
		cls.mode === attempt.mode &&
		(cls.syllabusId !== null) === fromTemplate &&
		// Lớp không theo giáo trình luôn bắt đầu với 0 buổi.
		(!fromTemplate || cls.sessionsTotal === attempt.sessionsTotal) &&
		cls.startDate === attempt.startDate &&
		cls.tuitionFee === attempt.tuitionFee &&
		schedule !== null &&
		sorted(schedule.days) === sorted(attempt.schedule.days) &&
		schedule.start === attempt.schedule.start &&
		schedule.end === attempt.schedule.end &&
		// Lớp vừa tạo thì chưa thể có học viên.
		!snapshot.enrollments.some((row) => row.classId === cls.id)
	);
}

/**
 * Tìm lớp vừa tạo khi câu trả lời bị mất. Dữ liệu lớp không có giờ tạo, nên
 * trùng tên thôi thì chưa đủ: có thể đó là lớp được tạo ở tab khác. `match` là
 * lớp nhận ra chắc chắn; không có thì `candidates` là các lớp cần hỏi lại.
 */
export function findCreatedClass(
	snapshot: KernelSnapshot,
	attempt: ClassCreateAttempt,
	knownIds: ReadonlySet<string>,
): { match?: KernelClassRow; candidates: KernelClassRow[] } {
	const candidates = snapshot.classes.filter(
		(cls) => !knownIds.has(cls.id) && cls.name === attempt.name,
	);
	const same = candidates.filter((cls) =>
		isAsSubmitted(cls, attempt, snapshot),
	);
	if (same.length === 1) return { match: same[0], candidates };
	return { candidates };
}

/** Hỏi lớp nào là lớp vừa tạo trước khi làm tiếp trên lớp đó. */
export function CreatedClassCheck({
	candidates,
	onPick,
	onNone,
}: {
	candidates: readonly KernelClassRow[];
	onPick: (cls: KernelClassRow) => void;
	onNone: () => void;
}) {
	// Nút “Tải lại & kiểm tra” vừa bấm đã biến mất.
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		ref.current?.focus();
	}, []);
	return (
		<div
			ref={ref}
			role="alert"
			tabIndex={-1}
			className="space-y-3 rounded-md border border-warn/50 bg-warn-soft p-3 text-sm outline-none"
		>
			<p>
				Đã có lớp trùng tên nhưng chưa chắc là lớp bạn vừa tạo, vì lớp này có
				thể được tạo ở nơi khác. Hãy kiểm tra trước khi tiếp tục.
			</p>
			<ul className="space-y-2">
				{candidates.map((cls) => (
					<li
						key={cls.id}
						className="flex flex-wrap items-center gap-2 rounded-md border bg-background p-3"
					>
						<div className="min-w-0 flex-1 basis-48">
							<p className="break-words font-medium [overflow-wrap:anywhere]">
								{cls.name}
							</p>
							<p className="text-muted-foreground text-xs">
								{[
									CLASS_TYPE_LABELS[cls.type],
									cls.level,
									formatSchedule(cls.schedule),
									cls.mode,
									cls.startDate && `bắt đầu ${fmtDue(cls.startDate)}`,
								]
									.filter(Boolean)
									.join(" · ")}
							</p>
						</div>
						<Button
							variant="outline"
							size="sm"
							aria-label={`Đúng là lớp này: ${cls.name}, ${formatSchedule(cls.schedule)}`}
							onClick={() => onPick(cls)}
						>
							Đúng là lớp này
						</Button>
					</li>
				))}
			</ul>
			<Button variant="ghost" size="sm" onClick={onNone}>
				Không phải, tạo lớp mới
			</Button>
		</div>
	);
}
