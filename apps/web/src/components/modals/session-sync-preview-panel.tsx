import {
	CURRICULUM_SESSION_SYNC_ERROR_CODES,
	type SyncClassSessionsSummary,
} from "@teacher-os/api/contracts";
import { formatViWeekdayDate } from "@teacher-os/api/vietnam-date";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { type HttpError, isHttpError } from "@/lib/kernel-load-state";

export const MAX_PREVIEW_DATES_SHOWN = 6;

export const LONG_CTA_WRAP_CLASS =
	"h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-center sm:shrink-0 sm:whitespace-nowrap";

export function formatSyncPreviewDate(dateISO: string): string {
	return formatViWeekdayDate(dateISO) || dateISO;
}

export function isSyncHashConflictError(error: unknown): boolean {
	if (!isHttpError(error)) return false;
	return (
		error.code === CURRICULUM_SESSION_SYNC_ERROR_CODES.SYNC_HASH_MISMATCH ||
		error.code === CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_STATE_CHANGED
	);
}

function summarizeInlineDates(dates: readonly string[]): string {
	const shown = dates
		.slice(0, MAX_PREVIEW_DATES_SHOWN)
		.map(formatSyncPreviewDate)
		.join(", ");
	const extra =
		dates.length > MAX_PREVIEW_DATES_SHOWN
			? ` (+${dates.length - MAX_PREVIEW_DATES_SHOWN} buổi khác)`
			: "";
	return `${shown}${extra}`;
}

export function formatSessionSyncErrorMessage(error: unknown): string {
	if (isHttpError(error)) {
		const mapped = mapSessionSyncHttpError(error);
		if (mapped !== undefined) return mapped;
	}
	return "Không tải được xem trước thay đổi buổi học. Vui lòng thử lại.";
}

export function mapSessionSyncHttpError(error: HttpError): string | undefined {
	const dates = error.blockingDates ?? [];
	const inlineDates =
		dates.length > 0 ? ` (${summarizeInlineDates(dates)})` : "";
	switch (error.code) {
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.FORBIDDEN:
			return "Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học của lớp.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_PAUSED:
			return "Lớp đang tạm dừng — mở lại lớp trước khi đồng bộ buổi học.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_NOT_FOUND:
			return "Lớp chưa có giáo trình để đồng bộ.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_CLASS_NOT_SUPPORTED:
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_SESSIONS_EXIST:
			return "Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình. Vui lòng chỉnh sửa từng buổi hoặc xóa buổi thủ công trước.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.LEGACY_UNDATED_CLASS:
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_INVALID_CLASS_SCHEDULE:
			return "Lớp có lịch học dạng cũ (thiếu ngày từng buổi) hoặc chưa đủ ngày khai giảng/khung giờ hợp lệ nên không thể tự động tính lịch buổi học.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS: {
			const target = error.targetLessonCount ?? 0;
			const protectedCount = error.protectedCount ?? 0;
			const pastUnmarked = error.pastUnmarkedCount ?? 0;
			if (pastUnmarked > 0 && protectedCount > target) {
				return `Giáo trình đích có ${target} bài nhưng lớp có ${protectedCount} buổi được bảo vệ (gồm ${pastUnmarked} buổi đã qua ngày chưa điểm danh). Chọn giáo trình ít nhất ${protectedCount} bài hoặc kiểm tra lại lịch buổi học.`;
			}
			return `Giáo trình đích có ${target} bài nhưng lớp đã học/được bảo vệ ${protectedCount} buổi. Hãy chọn giáo trình có ít nhất ${protectedCount} bài.`;
		}
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_ASSIGNMENTS:
			return `Không thể cắt buổi vì ${dates.length} buổi bị cắt đã có bài tập giao gắn kèm${inlineDates}. Vui lòng thu hồi hoặc chuyển bài tập sang buổi khác trước khi đồng bộ.`;
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_MATERIALS:
			return `Không thể cắt buổi vì ${dates.length} buổi bị cắt đã có tài liệu gắn riêng${inlineDates}. Vui lòng gỡ hoặc chuyển tài liệu sang buổi khác trước khi đồng bộ.`;
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_ABSENCE_SHIFT:
			return `Không thể cắt buổi vì ${dates.length} buổi bị cắt đang liên quan đến lịch dời buổi cá nhân hoặc nghỉ lễ${inlineDates}. Vui lòng kiểm tra lại lịch lớp trước khi đồng bộ.`;
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.SYNC_HASH_MISMATCH:
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_STATE_CHANGED:
			return "Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi ở nơi khác. Vui lòng tải lại xem trước để kiểm tra lại trước khi xác nhận.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_HOLIDAY_SCAN_CAP:
			return "Kỳ nghỉ lễ hiện tại phủ kín lịch học nên không thể tự động tính ngày cho buổi mới. Vui lòng kiểm tra lại lịch nghỉ lễ.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_EMPTY_TEMPLATE:
			return "Template chưa có bài học nào. Vui lòng thêm ít nhất 1 bài học trước khi đồng bộ.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_TOO_MANY_LESSONS:
			return "Template vượt quá giới hạn 52 buổi học của lớp.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE:
			return "Template quá lớn để đồng bộ.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND:
			return "Một số tài liệu gắn trong template không còn tồn tại trong ngân hàng tài liệu.";
		case CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING:
			return "Template gốc đã bị xóa. Vui lòng chọn template khác để đồng bộ.";
		default:
			return undefined;
	}
}

function CollapsibleDateList({
	testId,
	title,
	dates,
	description,
	tone = "neutral",
	renderLabel,
}: {
	testId: string;
	title: string;
	dates: readonly string[];
	description?: string;
	tone?: "neutral" | "warn" | "success" | "info";
	renderLabel?: (dateISO: string) => string;
}) {
	if (dates.length === 0) return null;
	const shown = dates.slice(0, MAX_PREVIEW_DATES_SHOWN);
	const hiddenCount = Math.max(0, dates.length - shown.length);
	const labelFor = renderLabel ?? formatSyncPreviewDate;
	const boxCls =
		tone === "warn"
			? "border-warn/50 bg-warn-soft text-foreground"
			: "border-border bg-muted/40 text-foreground";
	const titleCls = tone === "warn" ? "font-semibold text-warn" : "font-medium";
	return (
		<div
			data-testid={testId}
			className={cn("min-w-0 rounded-md border px-3.5 py-2.5 text-xs", boxCls)}
		>
			<div className={cn("flex items-center gap-2", titleCls)}>
				{tone === "success" ? (
					<span
						aria-hidden="true"
						className="size-2 shrink-0 rounded-full bg-[var(--success)]"
					/>
				) : tone === "warn" ? (
					<span
						aria-hidden="true"
						className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
					/>
				) : null}
				<span className="min-w-0 break-words">{title}</span>
			</div>
			{description ? (
				<p className="mt-1 break-words text-muted-foreground leading-relaxed">
					{description}
				</p>
			) : null}
			<ul className="mt-1.5 list-disc space-y-0.5 pl-5 tabular-nums">
				{shown.map((dateISO) => (
					<li key={dateISO} className="break-words">
						{labelFor(dateISO)}
					</li>
				))}
			</ul>
			{hiddenCount > 0 ? (
				<div className="mt-1.5">
					<p className="text-muted-foreground tabular-nums">
						+{hiddenCount} buổi khác
					</p>
					<details className="mt-1">
						<summary className="cursor-pointer font-medium text-foreground">
							Xem tất cả {dates.length} ngày
						</summary>
						<ul className="mt-1 list-disc space-y-0.5 pl-5 tabular-nums">
							{dates.map((dateISO) => (
								<li key={`all-${dateISO}`} className="break-words">
									{labelFor(dateISO)}
								</li>
							))}
						</ul>
					</details>
				</div>
			) : null}
		</div>
	);
}

function formatPackageRange(min: number | null, max: number | null): string {
	if (min === null || max === null) return "—";
	return min === max ? `${min}` : `${min}–${max}`;
}

export interface SessionSyncPreviewPanelProps {
	sourceLabel: string;
	targetSyllabusName: string;
	targetLessonCount: number;
	markPastCompleted: boolean;
	onToggleMarkPastCompleted: (next: boolean) => void;
	preview: SyncClassSessionsSummary | null;
	loading: boolean;
	previewError: HttpError | unknown | undefined;
	submitError: string | undefined;
	hashStale: boolean;
	saving: boolean;
	submitBlocked: boolean;
	isOnlineClass?: boolean;
	onReloadPreview: () => void;
	statusText: string;
	headingRef?: React.RefObject<HTMLDivElement | null>;
}

export function SessionSyncPreviewPanel({
	sourceLabel,
	targetSyllabusName,
	targetLessonCount,
	markPastCompleted,
	onToggleMarkPastCompleted,
	preview,
	loading,
	previewError,
	submitError,
	hashStale,
	saving,
	submitBlocked,
	isOnlineClass,
	onReloadPreview,
	statusText,
	headingRef,
}: SessionSyncPreviewPanelProps) {
	const markDoneDates =
		preview?.pastUpcomingSessions
			.filter((s) => s.willMarkCompleted)
			.map((s) => s.date) ?? [];
	const markDoneDateSet = new Set(markDoneDates);
	const pastKeptUpcomingDates =
		preview?.pastUpcomingSessions
			.filter((s) => !s.willMarkCompleted)
			.map((s) => s.date) ?? [];
	const pastKeptUpcomingDateSet = new Set(pastKeptUpcomingDates);
	const addedDates = preview?.addedSessions.map((s) => s.date) ?? [];
	const addedStatusByDate = new Map(
		(preview?.addedSessions ?? []).map((s) => [s.date, s.status]),
	);
	const deltaSessions = preview
		? preview.afterSessionsTotal - preview.beforeSessionsTotal
		: 0;
	const keptCompletedCount = preview
		? preview.protectedSessions.filter(
				(s) =>
					s.reason !== "past-ended" &&
					!markDoneDateSet.has(s.date) &&
					!pastKeptUpcomingDateSet.has(s.date),
			).length
		: 0;
	const markDoneSessionCount = markDoneDates.length;
	const pastKeptUpcomingCount = preview
		? new Set([
				...pastKeptUpcomingDates,
				...preview.protectedSessions
					.filter(
						(s) => s.reason === "past-ended" && !markDoneDateSet.has(s.date),
					)
					.map((s) => s.date),
			]).size
		: 0;
	const addedTeachingCount = preview
		? preview.addedSessions.filter((s) => s.status !== "holiday").length
		: 0;
	const removedTeachingCount = preview?.trimmedTeachingDates.length ?? 0;

	const blockingDates = isHttpError(previewError)
		? (previewError.blockingDates ?? [])
		: [];
	const isInitialLoading = loading && !preview && !previewError;

	return (
		<div
			data-testid="session-sync-preview-panel"
			className="flex min-w-0 flex-col gap-3"
		>
			<div
				ref={headingRef}
				tabIndex={-1}
				className="space-y-2 rounded-md border border-border bg-muted/30 px-3.5 py-2.5 outline-none"
			>
				<p className="min-w-0 break-words text-muted-foreground text-sm">
					{sourceLabel}{" "}
					<strong className="font-medium text-foreground">
						{targetSyllabusName}
					</strong>{" "}
					<span className="tabular-nums">({targetLessonCount} bài học)</span>
				</p>
				<label className="flex cursor-pointer items-start gap-2.5 text-xs">
					<input
						type="checkbox"
						data-testid="sync-mark-past-done-toggle"
						checked={markPastCompleted}
						disabled={saving || submitBlocked}
						onChange={(e) => onToggleMarkPastCompleted(e.target.checked)}
						className="mt-0.5 size-4 shrink-0 rounded border border-input accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
					/>
					<span className="min-w-0 break-words">
						<span className="font-medium text-foreground">
							Tự đánh dấu 'Đã học' các buổi đã qua ngày
						</span>
						<span className="mt-0.5 block text-muted-foreground">
							Bỏ chọn sẽ giữ các buổi quá khứ chưa điểm danh ở trạng thái Sắp
							tới (vẫn được bảo vệ, không bị cắt).
						</span>
					</span>
				</label>
			</div>

			<div
				role="status"
				aria-live="polite"
				className="min-h-4 text-muted-foreground text-xs"
			>
				{statusText}
			</div>

			{isInitialLoading ? (
				<div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
					{[1, 2, 3, 4].map((key) => (
						<div
							key={key}
							className="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
						/>
					))}
				</div>
			) : null}

			{previewError ? (
				<div
					role="alert"
					className="flex min-w-0 flex-col gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3.5 py-3 text-foreground text-xs"
				>
					<p className="break-words leading-relaxed">
						{formatSessionSyncErrorMessage(previewError)}
					</p>
					{blockingDates.length > 0 ? (
						<div className="tabular-nums">
							<ul className="list-disc space-y-0.5 pl-5">
								{blockingDates
									.slice(0, MAX_PREVIEW_DATES_SHOWN)
									.map((dateISO) => (
										<li key={dateISO} className="break-words">
											{formatSyncPreviewDate(dateISO)}
										</li>
									))}
							</ul>
							{blockingDates.length > MAX_PREVIEW_DATES_SHOWN ? (
								<details className="mt-1">
									<summary className="cursor-pointer font-medium">
										Xem tất cả {blockingDates.length} ngày
									</summary>
									<ul className="mt-1 list-disc space-y-0.5 pl-5">
										{blockingDates.map((dateISO) => (
											<li key={`blk-${dateISO}`} className="break-words">
												{formatSyncPreviewDate(dateISO)}
											</li>
										))}
									</ul>
								</details>
							) : null}
						</div>
					) : null}
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="sync-preview-reload-btn"
							disabled={saving || loading}
							onClick={onReloadPreview}
						>
							Thử tải lại xem trước
						</Button>
					</div>
				</div>
			) : null}

			{preview && !previewError ? (
				<div
					className={cn(
						"flex min-w-0 flex-col gap-3 transition-opacity duration-[150ms]",
						loading && "opacity-60",
					)}
				>
					{preview.isNoOp ? (
						<div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-foreground text-xs sm:items-center">
							<span
								aria-hidden="true"
								className="mt-1 size-2 shrink-0 rounded-full bg-[var(--success)] sm:mt-0"
							/>
							<span className="min-w-0 break-words">
								Lịch buổi học, gói buổi và giáo trình đã khớp — không có thay
								đổi nào cần áp dụng.
							</span>
						</div>
					) : null}

					<div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
						<div className="min-w-0 rounded-lg border border-border bg-card p-3">
							<p className="text-muted-foreground text-xs">
								Tổng số buổi của lớp
							</p>
							<div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-semibold text-sm tabular-nums">
								<span>{preview.beforeSessionsTotal}</span>
								<span aria-hidden="true" className="text-muted-foreground">
									→
								</span>
								<span className="sr-only">thành</span>
								<span>{preview.afterSessionsTotal} buổi</span>
								<span
									className={cn(
										"font-medium text-xs",
										deltaSessions > 0
											? "text-[var(--success)]"
											: deltaSessions < 0
												? "text-destructive"
												: "text-muted-foreground",
									)}
								>
									(
									{deltaSessions > 0
										? `+${deltaSessions} buổi`
										: deltaSessions < 0
											? `${deltaSessions} buổi`
											: "Không đổi"}
									)
								</span>
							</div>
						</div>

						<div className="min-w-0 rounded-lg border border-border bg-card p-3">
							<p className="text-muted-foreground text-xs">Gói buổi học viên</p>
							{preview.packageImpact.affectedEnrollmentCount === 0 ? (
								<p className="mt-1 text-muted-foreground text-xs">
									Chưa có học viên đăng ký (chỉ cập nhật số buổi của lớp)
								</p>
							) : (
								<>
									<div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-semibold text-sm tabular-nums">
										<span>
											{formatPackageRange(
												preview.packageImpact.beforeMin,
												preview.packageImpact.beforeMax,
											)}
										</span>
										<span aria-hidden="true" className="text-muted-foreground">
											→
										</span>
										<span className="sr-only">thành</span>
										<span>
											{formatPackageRange(
												preview.packageImpact.afterMin,
												preview.packageImpact.afterMax,
											)}{" "}
											buổi
										</span>
									</div>
									<p className="mt-0.5 text-muted-foreground text-xs tabular-nums">
										Áp dụng cho {preview.packageImpact.affectedEnrollmentCount}{" "}
										học viên
									</p>
								</>
							)}
						</div>

						<div className="min-w-0 rounded-lg border border-border bg-card p-3">
							<p className="text-muted-foreground text-xs">
								Tiến độ bài trên giáo trình
							</p>
							<div className="mt-1 space-y-0.5 text-xs tabular-nums">
								<p>
									Đã dạy: {preview.syllabusProgress.doneBefore}{" "}
									<span aria-hidden="true">→</span>{" "}
									<strong>{preview.syllabusProgress.doneAfter} bài</strong>
								</p>
								{preview.syllabusProgress.currentBefore > 0 ? (
									<p>
										Đang học: {preview.syllabusProgress.currentBefore}{" "}
										<span aria-hidden="true">→</span>{" "}
										{preview.syllabusProgress.currentAfter} bài
									</p>
								) : null}
								<p>
									Sắp tới: {preview.syllabusProgress.upcomingBefore}{" "}
									<span aria-hidden="true">→</span>{" "}
									<strong>{preview.syllabusProgress.upcomingAfter} bài</strong>
								</p>
							</div>
						</div>

						<div className="min-w-0 rounded-lg border border-border bg-card p-3">
							<p className="text-muted-foreground text-xs">
								Phân loại buổi học thực tế
							</p>
							<ul className="mt-1 space-y-0.5 text-xs tabular-nums">
								<li className="flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className="size-2 shrink-0 rounded-full bg-[var(--success)]"
									/>
									<span>
										Đã học / đã điểm danh (giữ nguyên): {keptCompletedCount}{" "}
										buổi
									</span>
								</li>
								<li className="flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className={cn(
											"size-2 shrink-0 rounded-full",
											markDoneSessionCount > 0
												? "bg-[var(--warn)]"
												: "bg-muted-foreground",
										)}
									/>
									<span>
										Quá khứ sẽ đánh dấu Đã học: {markDoneSessionCount} buổi
									</span>
								</li>
								{pastKeptUpcomingCount > 0 ? (
									<li className="flex items-center gap-1.5">
										<span
											aria-hidden="true"
											className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
										/>
										<span>
											Quá khứ giữ Sắp tới (được bảo vệ): {pastKeptUpcomingCount}{" "}
											buổi
										</span>
									</li>
								) : null}
								<li className="flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className={cn(
											"size-2 shrink-0 rounded-full",
											addedTeachingCount > 0
												? "bg-[var(--success)]"
												: "bg-muted-foreground",
										)}
									/>
									<span>Sắp tới sẽ thêm mới: +{addedTeachingCount} buổi</span>
								</li>
								<li className="flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className={cn(
											"size-2 shrink-0 rounded-full",
											removedTeachingCount > 0
												? "bg-destructive"
												: "bg-muted-foreground",
										)}
									/>
									<span>Sắp tới sẽ cắt bỏ: -{removedTeachingCount} buổi</span>
								</li>
							</ul>
							{preview.nonTeachingCount > 0 ? (
								<p className="mt-1 text-muted-foreground text-xs tabular-nums">
									{preview.nonTeachingCount} buổi nghỉ lễ/dời cá nhân được giữ
									nguyên, không tính vào số buổi giáo trình.
								</p>
							) : null}
						</div>
					</div>

					<CollapsibleDateList
						testId="sync-preview-mark-done-dates"
						title={`Buổi đã qua ngày sẽ đánh dấu Đã học (${markDoneDates.length} buổi)`}
						dates={markDoneDates}
						tone="neutral"
					/>

					<CollapsibleDateList
						testId="sync-preview-added-dates"
						title={`Buổi Sắp tới sẽ thêm mới (${addedDates.length} ngày)`}
						dates={addedDates}
						tone="success"
						renderLabel={(dateISO) => {
							const st = addedStatusByDate.get(dateISO);
							if (st === "holiday") {
								return `${formatSyncPreviewDate(dateISO)} (rơi vào kỳ nghỉ — dời bù)`;
							}
							if (st === "cancelled") {
								return `${formatSyncPreviewDate(dateISO)} (nghỉ lễ hủy buổi)`;
							}
							return formatSyncPreviewDate(dateISO);
						}}
					/>

					<CollapsibleDateList
						testId="sync-preview-removed-dates"
						title={`${preview.trimmedTeachingDates.length} buổi 'Sắp tới' sẽ bị cắt bỏ khỏi lịch lớp & lịch học viên`}
						dates={preview.trimmedTeachingDates}
						description="Các buổi này sẽ bị gỡ khỏi lịch lớp và lịch học viên. Hành động không thể hoàn tác."
						tone="warn"
					/>

					<CollapsibleDateList
						testId="sync-preview-preserved-recordings"
						title={`${preview.preservedRecordingDates.length} buổi bị cắt có video recording sẽ được bảo toàn`}
						dates={preview.preservedRecordingDates}
						description="Dòng ghi hình và file lưu trữ R2 sẽ được giữ nguyên; chỉ gỡ thông tin phòng Zoom tương lai."
						tone="neutral"
					/>

					<CollapsibleDateList
						testId="sync-preview-zoom-warning"
						title={`${preview.zoomDeletedDates.length} buổi bị cắt đã có phòng Zoom`}
						dates={preview.zoomDeletedDates}
						description="Phòng Zoom tương lai trên các ngày bị cắt sẽ được hủy tự động (best-effort) sau khi áp dụng; video recording đã lưu (nếu có) vẫn được bảo toàn."
						tone="warn"
					/>

					{isOnlineClass && addedTeachingCount > 0 ? (
						<p className="text-muted-foreground text-xs">
							Các buổi thêm mới chưa có link Zoom — bạn có thể bấm &quot;Tạo
							link Zoom tự động&quot; ở tab Buổi học sau khi đồng bộ.
						</p>
					) : null}

					<div
						data-testid="sync-preview-invoice-notice"
						className="min-w-0 rounded-md border border-border bg-muted/50 px-3.5 py-2.5 text-muted-foreground text-xs leading-relaxed"
					>
						<strong className="font-medium text-foreground">
							Không ảnh hưởng hóa đơn đã phát hành:
						</strong>{" "}
						Học phí đã chốt, công nợ và hóa đơn đã xuất của học viên giữ nguyên;
						thao tác chỉ điều chỉnh lịch buổi học và tổng số buổi trong gói.
					</div>
				</div>
			) : null}

			{submitError || hashStale ? (
				<div
					role="alert"
					className="flex min-w-0 flex-col gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3.5 py-2.5 text-foreground text-xs"
				>
					<p className="break-words leading-relaxed">
						{submitError ??
							"Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi ở nơi khác. Vui lòng tải lại xem trước để kiểm tra lại trước khi xác nhận."}
					</p>
					{hashStale ? (
						<div>
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="sync-preview-reload-btn"
								disabled={saving || loading}
								onClick={onReloadPreview}
							>
								Tải lại xem trước
							</Button>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
