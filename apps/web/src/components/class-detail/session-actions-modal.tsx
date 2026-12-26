import {
	CLASS_ERROR_CODES,
	type KernelSessionMeetingRow,
	RECORDING_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { useState } from "react";
import { SessionZoomPanel } from "@/components/schedule/session-zoom-panel";
import { Button } from "@/components/ui/button";
import { DatePickerInput } from "@/components/ui/date-picker-input";
import { Field, Input } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import {
	type ClassSession,
	type ClassSessionLesson,
	formatSessionDate,
	sessionIsEligibleDate,
	sessionRowTargets,
} from "@/lib/class-sessions";
import { todayISOVietnam } from "@/lib/week-grid";

/**
 * Per-occurrence actions + edit form (#98 Phase 4 / option 3 of #93).
 *
 * Threaded-contract rules (same discipline as the #91 roster modal):
 * - this file never imports dispatch/useDirectKernelAction — every write is
 *   a callback prop returning an `OccurrenceActionResult` the route owns;
 * - exactly ONE summary toast per action, composed at the ROUTE from the
 *   server-truthful `{updated, skipped}` payload (never snapshot-derived);
 * - names below are display-only; targeting keys off `dateISO` identity so a
 *   successful moveDate can never re-bind to another bucket when chronology
 *   reorders (red-team round-2 N4) — the parent closes after a successful
 *   move and toasts the summary;
 * - the parent mounts with `key={dateISO}`, so state below (prefill C4)
 *   initializes once per bound occurrence without effect plumbing.
 */
export interface OccurrenceActionResult {
	ok: boolean;
	updated?: number;
	skipped?: number;
	/** Machine reason carried by HttpError (the 409/404 family). */
	reason?: string;
	/** Machine error code carried by HttpError (e.g. CLASS_PAUSED). */
	code?: string;
}

export type OccurrenceEditPayload = Partial<{
	moveDate: string;
	time: string;
	dur: number;
	topic: string;
	zoom: string;
}>;

export interface SessionActionsModalProps {
	classId?: string;
	session: ClassSession | null;
	meeting?: KernelSessionMeetingRow;
	canResetZoom?: boolean;
	onRefreshed?: () => Promise<boolean>;
	studentById: (id: string) => { name: string } | undefined;
	isPaused?: boolean;
	onClose: () => void;
	onComplete: (dateISO: string) => Promise<OccurrenceActionResult>;
	onCancelOccurrence: (dateISO: string) => Promise<OccurrenceActionResult>;
	onSaveEdit: (
		dateISO: string,
		payload: OccurrenceEditPayload,
	) => Promise<OccurrenceActionResult>;
	onDeleteOccurrence?: (dateISO: string) => Promise<OccurrenceActionResult>;
}

function bucketHead(
	rows: ClassSessionLesson[],
): ClassSessionLesson | undefined {
	return [...rows].sort((a, b) => a.id.localeCompare(b.id))[0];
}

export function SessionActionsModal({
	classId,
	session,
	meeting,
	canResetZoom = false,
	onRefreshed,
	studentById,
	isPaused = false,
	onClose,
	onComplete,
	onCancelOccurrence,
	onSaveEdit,
	onDeleteOccurrence,
}: SessionActionsModalProps) {
	const [pending, setPending] = useState(false);
	const [confirming, setConfirming] = useState<
		"complete" | "cancel" | "delete" | null
	>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [formError, setFormError] = useState<string | null>(null);

	// Prefill (C4): initializers run once per mounted key (parent sets key).
	const head = bucketHead(session?.rows ?? []);
	const baseTopic = originalTopic(head) || (session?.topic ?? "");
	const baseTime = head?.time ?? session?.time ?? "";
	const baseDur = head
		? String(head.dur)
		: session?.dur
			? String(session.dur)
			: "";
	const baseZoom = head?.zoom ?? session?.zoom ?? "";

	const [topic, setTopic] = useState(baseTopic);
	const [time, setTime] = useState(baseTime);
	const [durText, setDurText] = useState(baseDur);
	const [moveDate, setMoveDate] = useState("");
	const [moveDateInvalid, setMoveDateInvalid] = useState(false);

	if (session === null) {
		return (
			<Modal open={false} onClose={onClose} title="Điều chỉnh buổi">
				<span />
			</Modal>
		);
	}

	const today = todayISOVietnam();
	const eligible = sessionIsEligibleDate(session, today);
	const targets = sessionRowTargets(session);
	const targetNames = targets.map(
		(r) => studentById(r.sid)?.name ?? "Học viên",
	);

	async function runAction(
		action: () => Promise<OccurrenceActionResult>,
	): Promise<OccurrenceActionResult> {
		setPending(true);
		setNotice(null);
		setFormError(null);
		try {
			return await action();
		} finally {
			setPending(false);
			setConfirming(null);
		}
	}

	function summarize(result: OccurrenceActionResult): string {
		if (!result.ok) {
			if (result.code === CLASS_ERROR_CODES.CLASS_PAUSED) {
				return "Lớp đang tạm dừng — không thể thực hiện thao tác giảng dạy này.";
			}
			if (result.code === RECORDING_ERROR_CODES.LOCKED) {
				return "Buổi học hoặc ngày đích đang có video recording còn hạn lưu trữ nên không thể thao tác.";
			}
			switch (result.reason) {
				case "use-occurrence-endpoint":
					return "Buổi này đã có định danh — hãy dùng biểu mẫu Điều chỉnh buổi.";
				case "date-occupied":
					return "Ngày đích đã có buổi khác.";
				case "not-found":
					return "Buổi không còn tồn tại.";
				case "cannot-delete-completed":
					return "Không thể xóa buổi học đã điểm danh hoặc hoàn thành.";
				default:
					return "Không lưu được — dữ liệu chưa được ghi lên máy chủ.";
			}
		}
		const total = (result.updated ?? 0) + (result.skipped ?? 0);
		return result.skipped && result.skipped > 0
			? `${result.updated}/${total} học viên (${result.skipped} đã chốt trước đó)`
			: "";
	}

	const editPayload = (): OccurrenceEditPayload => {
		const payload: OccurrenceEditPayload = {};
		if (topic !== baseTopic) payload.topic = topic;
		if (time !== baseTime) payload.time = time;
		if (durText !== "" && durText !== baseDur) payload.dur = Number(durText); // empty text never mints dur:0 -> 400 noise
		if (moveDate !== "" && moveDate !== session.dateISO)
			payload.moveDate = moveDate;
		return payload;
	};

	const moveDatePending = moveDate !== "" || moveDateInvalid;

	return (
		<Modal
			open={true}
			onClose={onClose}
			title={`Điều chỉnh buổi — ${formatSessionDate(session.dateISO)} · ${session.time}`}
			footer={
				<Button
					type="button"
					variant="secondary"
					size="sm"
					disabled={pending}
					onClick={onClose}
				>
					Đóng
				</Button>
			}
		>
			<div className="space-y-5">
				{notice && (
					<p role="status" className="text-primary text-sm">
						{notice}
					</p>
				)}

				<section className="space-y-2">
					<h3 className="font-medium text-sm">Hành động cả lớp</h3>
					{targetNames.length > 0 ? (
						<ul className="list-disc space-y-0.5 pl-5 text-muted-foreground text-xs">
							{targetNames.map((name, i) => (
								<li key={`${name}-${i}`}>{name}</li>
							))}
						</ul>
					) : (
						<p className="text-muted-foreground text-xs">
							{session.rows.length === 0
								? "Chưa có học viên nào trong lớp."
								: "Cả lớp đã chốt cho buổi này."}
						</p>
					)}
					<div className="flex flex-wrap gap-2 pt-1">
						<Button
							type="button"
							size="sm"
							disabled={
								isPaused ||
								pending ||
								!eligible ||
								targets.length === 0 ||
								moveDatePending
							}
							onClick={() => setConfirming("complete")}
						>
							Hoàn thành buổi
						</Button>
						<Button
							type="button"
							variant="danger"
							size="sm"
							disabled={pending || targets.length === 0 || moveDatePending}
							onClick={() => setConfirming("cancel")}
						>
							Hủy buổi
						</Button>
						{onDeleteOccurrence && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="border-danger/30 text-danger hover:bg-danger/10 hover:text-danger"
								disabled={
									pending ||
									moveDatePending ||
									session.rows.some((r) => r.status === "completed")
								}
								onClick={() => setConfirming("delete")}
							>
								Xóa buổi học
							</Button>
						)}
					</div>
					{isPaused && targets.length > 0 && (
						<p className="text-muted-foreground text-xs">
							Lớp đang tạm dừng — không thể đánh dấu hoàn thành buổi học.
						</p>
					)}
					{!eligible && targets.length > 0 && (
						<p className="text-muted-foreground text-xs">
							Buổi diễn ra sau hôm nay — Hoàn thành mở khi đến buổi.
						</p>
					)}
					{confirming !== null && (
						<div
							role="alertdialog"
							className="space-y-2 rounded border border-danger/40 bg-muted/40/50 p-3"
						>
							<p className="font-medium text-sm">
								{confirming === "complete"
									? `Xác nhận hoàn thành cho ${targetNames.length} học viên?`
									: confirming === "cancel"
										? `Xác nhận hủy buổi — ${targetNames.length} học viên sẽ bị hủy:`
										: "Xác nhận xóa hoàn toàn buổi học này khỏi lớp?"}
							</p>
							<ul className="list-decimal pl-5 text-xs">
								{targetNames.map((n, i) => (
									<li key={`${n}-${i}`}>{n}</li>
								))}
							</ul>
							<p className="text-danger text-xs">Không thể hoàn tác.</p>
							<div className="flex gap-2">
								<Button
									type="button"
									variant={confirming === "complete" ? "primary" : "danger"}
									size="sm"
									disabled={pending}
									onClick={() => {
										const date = session.dateISO;
										const actionType = confirming;
										void runAction(() =>
											actionType === "complete"
												? onComplete(date)
												: actionType === "cancel"
													? onCancelOccurrence(date)
													: onDeleteOccurrence
														? onDeleteOccurrence(date)
														: Promise.resolve({ ok: false }),
										).then((result) => {
											if (result.ok && actionType === "delete") {
												onClose();
												return;
											}
											if (!result.ok) {
												setNotice(summarize(result));
											}
										});
									}}
								>
									{pending ? "Đang lưu…" : "Xác nhận"}
								</Button>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									disabled={pending}
									onClick={() => setConfirming(null)}
								>
									Quay lại
								</Button>
							</div>
						</div>
					)}
				</section>

				<section className="space-y-3 border-border border-t pt-4">
					{classId && (
						<SessionZoomPanel
							classId={classId}
							dateISO={session.dateISO}
							zoom={baseZoom}
							status={
								session.rows.some((r) => r.status === "holiday")
									? "holiday"
									: session.rows.length > 0 &&
											session.rows.every((r) => r.status === "cancelled")
										? "cancelled"
										: session.rows.some((r) => r.status === "completed")
											? "completed"
											: "upcoming"
							}
							meeting={meeting}
							canResetZoom={canResetZoom}
							onRefreshed={() => onRefreshed?.() ?? Promise.resolve(true)}
						/>
					)}
					<h3 className="font-medium text-sm">Chỉnh sửa buổi</h3>
					<Field label="Chủ đề">
						<Input
							value={topic}
							onChange={(e) => setTopic(e.target.value)}
							disabled={pending}
						/>
					</Field>
					<div className="grid grid-cols-2 gap-3">
						<Field label="Giờ bắt đầu">
							<Input
								value={time}
								onChange={(e) => setTime(e.target.value)}
								placeholder="19:00"
								disabled={pending}
							/>
						</Field>
						<Field label="Thời lượng (phút)">
							<Input
								value={durText}
								inputMode="numeric"
								onChange={(e) => setDurText(e.target.value.replace(/\D/g, ""))}
								disabled={pending}
							/>
						</Field>
					</div>
					<Field label="Dời sang ngày">
						<DatePickerInput
							value={moveDate}
							todayISO={today}
							onChange={(nextIso) => {
								setMoveDate(nextIso);
								setFormError(null);
							}}
							onInvalidChange={(invalid) => {
								setMoveDateInvalid(invalid);
								if (!invalid) setFormError(null);
							}}
							disabled={pending}
						/>
					</Field>
					{formError && (
						<p role="alert" className="text-danger text-xs">
							{formError}
						</p>
					)}
					<Button
						type="button"
						size="sm"
						disabled={pending}
						onClick={() => {
							setNotice(null);
							setFormError(null);
							if (moveDateInvalid) {
								setFormError(
									"Ngày dời không hợp lệ — nhập theo định dạng dd/mm/yyyy.",
								);
								return;
							}
							const payload = editPayload();
							if (Object.keys(payload).length === 0) {
								setNotice("Chưa có thay đổi nào để lưu.");
								return;
							}
							const isMove = payload.moveDate !== undefined;
							void runAction(() => onSaveEdit(session.dateISO, payload)).then(
								(result) => {
									if (result.ok && isMove) {
										// Identity moved — close so nothing stays bound to a
										// stale chronology position (N4); route owns toast.
										onClose();
										return;
									}
									if (result.ok) {
										return; // route toast already summarized the counts
									}
									if (result.code === RECORDING_ERROR_CODES.LOCKED) {
										setFormError(
											"Ngày đích đang có video recording lưu trên hệ thống — chọn ngày khác.",
										);
										return;
									}
									if (result.reason === "date-occupied") {
										setFormError("Ngày đích đã có buổi — chọn ngày khác.");
										return;
									}
									setNotice(summarize(result));
								},
							);
						}}
					>
						{pending ? "Đang lưu…" : "Lưu thay đổi"}
					</Button>
				</section>
			</div>
		</Modal>
	);
}

function originalTopic(head: ClassSessionLesson | undefined): string {
	return head?.topic ?? "";
}
