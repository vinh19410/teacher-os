import { formatVietnamLongDate } from "@/lib/student-overview-selectors";

export interface GreetingHeaderProps {
	studentName: string;
	fallbackName?: string;
	dueSoonCount: number;
	overdueCount?: number;
	remainingSessionsToday?: number;
	totalSessionsToday?: number;
	nowMs?: number;
}

function normalizeDisplayName(value: string | null | undefined): string {
	return (value ?? "").trim().replace(/\s+/g, " ");
}

/** Chuẩn hoá tên hiển thị của học viên cho lời chào trang chủ. */
export function resolveStudentGreetingName(
	studentName: string | null | undefined,
	fallbackName?: string | null,
): string {
	const primary = normalizeDisplayName(studentName);
	if (primary) return primary;
	const fallback = normalizeDisplayName(fallbackName);
	if (fallback) return fallback;
	return "bạn";
}

export function GreetingHeader({
	studentName,
	fallbackName,
	dueSoonCount,
	overdueCount = 0,
	remainingSessionsToday,
	totalSessionsToday,
	nowMs,
}: GreetingHeaderProps) {
	const dateLabel = formatVietnamLongDate(nowMs ?? Date.now());
	const displayName = resolveStudentGreetingName(studentName, fallbackName);

	const assignmentSummary =
		overdueCount > 0 && dueSoonCount > 0 ? (
			<>
				Bạn có{" "}
				<strong className="font-semibold text-foreground">
					{overdueCount} bài quá hạn
				</strong>{" "}
				và{" "}
				<strong className="font-semibold text-foreground">
					{dueSoonCount} bài sắp đến hạn
				</strong>
			</>
		) : overdueCount > 0 ? (
			<>
				Bạn có{" "}
				<strong className="font-semibold text-foreground">
					{overdueCount} bài quá hạn
				</strong>
			</>
		) : dueSoonCount > 0 ? (
			<>
				Bạn có{" "}
				<strong className="font-semibold text-foreground">
					{dueSoonCount} bài sắp đến hạn
				</strong>
			</>
		) : (
			<>Bạn không còn bài nào sắp đến hạn</>
		);

	let scheduleSummary: React.ReactNode = ".";
	if (remainingSessionsToday !== undefined) {
		if (remainingSessionsToday > 0) {
			scheduleSummary = (
				<>
					; còn{" "}
					<strong className="font-semibold text-foreground">
						{remainingSessionsToday} buổi học
					</strong>{" "}
					hôm nay.
				</>
			);
		} else if (totalSessionsToday === 0) {
			scheduleSummary = "; hôm nay không có buổi học.";
		} else {
			scheduleSummary = "; đã xong lịch học hôm nay.";
		}
	}

	return (
		<header className="mb-8 space-y-2">
			{dateLabel ? (
				<p className="text-muted-foreground text-sm">{dateLabel}</p>
			) : null}
			<h1 className="break-words font-semibold text-2xl text-foreground tracking-tight [overflow-wrap:anywhere] md:text-3xl">
				Chào {displayName}
			</h1>
			<p
				aria-live="polite"
				className="max-w-[62ch] text-base text-muted-foreground"
			>
				{assignmentSummary}
				{scheduleSummary}
			</p>
		</header>
	);
}
