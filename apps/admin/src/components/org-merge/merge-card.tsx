import type {
	OrgMergeAction,
	OrgMergeDifference,
	OrgMergeState,
	OrgMergeUndoCheckResponse,
} from "@teacher-os/api/org-merge-contracts";
import {
	ConfirmActionDialog,
	formatFeedbackDateTime,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { ArrowRight, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusChip } from "@/components/centers/center-ui";
import { cn } from "@/lib/cn";
import {
	checkMergeUndo,
	finishMerge,
	releaseMerge,
	runMergeStep,
	undoMerge,
} from "@/lib/repos/org-merge";
import { Bullets } from "./merge-details";
import {
	actionLabel,
	CENTER_WAIT_NOTE,
	CENTER_WAIT_PHASES,
	formatCountdown,
	isReleased,
	isTakingBack,
	mergeWait,
	phaseView,
	UNDONE_LIMITS,
} from "./merge-phase";
import { ProblemPanel } from "./merge-problem";
import { ReleaseDialog, ReleasePanel, ResumeDialog } from "./release-steps";
import { UndoDialog } from "./undo-dialog";
import {
	type MergeControl,
	type MergeProblem,
	useNow,
} from "./use-merge-control";

const RECHECK_PHASES: ReadonlySet<OrgMergeState["phase"]> = new Set([
	"checked",
	"check-expired",
]);

function MergeRoute({ merge }: { merge: OrgMergeState }) {
	return (
		<span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
			<span className="min-w-0 break-words">{merge.teacherName}</span>
			<ArrowRight
				aria-label="gộp vào"
				role="img"
				className="size-4 shrink-0 text-muted-foreground"
			/>
			<span className="min-w-0 break-words">{merge.targetName}</span>
		</span>
	);
}

/** Đồng hồ đếm ngược; không đọc to từng giây. */
function Countdown({ until, now }: { until: number; now: number }) {
	return (
		<span
			role="timer"
			aria-live="off"
			className="font-semibold text-2xl tabular-nums"
			data-testid="merge-countdown"
		>
			{formatCountdown(until - now)}
		</span>
	);
}

/** Lời báo riêng của Hoàn tất: bước này luôn bấm lại được và làm tiếp từ chỗ dở. */
function finishProblem(found: MergeProblem, confirmed: boolean): MergeProblem {
	if (found.unknown) {
		return {
			...found,
			note: "Hoàn tất có thể đã dừng giữa chừng. Nếu vẫn còn nút Hoàn tất, bấm lại để làm tiếp từ chỗ đang dở.",
		};
	}
	if (found.code === "DATA_CHANGED") {
		return {
			...found,
			message:
				"Có người khác vừa thao tác trên lần gộp này cùng lúc nên lượt bấm của bạn dừng lại. Trạng thái đang hiện vừa được đọc lại.",
			note: "Nếu vẫn còn nút Hoàn tất, bấm lại để làm tiếp từ chỗ đang dở.",
		};
	}
	if (confirmed && found.differences) {
		return {
			...found,
			note: "Dữ liệu lại đổi sau khi bạn xác nhận nên lời xác nhận đó không được dùng. Đọc lại cả danh sách mới dưới đây, kể cả chỗ trông như cũ.",
		};
	}
	return found;
}

export function MergeCard({
	merge,
	control,
	onRecheck,
}: {
	merge: OrgMergeState;
	control: MergeControl;
	/** Mở lại phần xem trước cho đúng giáo viên và trung tâm này. */
	onRecheck: (merge: OrgMergeState) => void;
}) {
	const { batchId, phase, actions, teacherLocked } = merge;
	const now = useNow(teacherLocked);
	const [undoCheck, setUndoCheck] = useState<OrgMergeUndoCheckResponse | null>(
		null,
	);
	const [confirming, setConfirming] = useState<
		"apply" | "cancel" | "release" | "resume" | null
	>(null);
	// Bước bị từ chối thì lý do đã gõ vẫn còn khi mở lại hộp thoại.
	const [reason, setReason] = useState("");
	const view = phaseView(phase);
	const wait = mergeWait(merge, now);
	const busy = control.running !== null;
	const problem = control.problem?.batchId === batchId ? control.problem : null;

	// Chỉ còn chờ xác nhận thì nút chính nằm trong khung báo lệch.
	const awaitsAccept =
		(problem?.differences?.length ?? 0) > 0 &&
		(problem?.differences ?? []).every(({ acceptable }) => acceptable);

	const step = async (
		name: "apply" | "finish" | "cancel",
		accepted: OrgMergeDifference[] = [],
	) => {
		const result = await control.run(`${name}:${batchId}`, batchId, () =>
			name === "finish"
				? finishMerge(batchId, accepted)
				: runMergeStep(name, batchId),
		);
		setConfirming(null);
		if (!result) return;
		if (!result.answer) {
			if (name === "finish") {
				control.showProblem(finishProblem(result.problem, accepted.length > 0));
			}
			return;
		}
		const { state } = result.answer;
		if (state.phase === "merged") {
			toast.success(
				name === "cancel"
					? "Đã thôi hoàn tác. Dữ liệu vẫn ở trung tâm."
					: "Đã gộp xong và mở khóa cho giáo viên.",
			);
		} else if (state.phase === "undone") {
			toast.success("Đã hoàn tác xong và mở khóa cho giáo viên.", {
				description:
					"Nhắc giáo viên tạo lại kết nối ứng dụng AI (MCP) nếu trước đây có dùng.",
			});
		} else if (state.phase === "cancelled") {
			toast.success("Đã hủy lần gộp.");
		}
	};
	const release = async () => {
		const result = await control.run(`release:${batchId}`, batchId, () =>
			releaseMerge(batchId, reason),
		);
		setConfirming(null);
		if (!result?.answer) return;
		setReason("");
		toast.warning("Đã mở khóa cho giáo viên. Dữ liệu chưa được đối chiếu.", {
			description: "Lần này vẫn còn dở. Nhớ quay lại khóa lại và đối chiếu.",
		});
	};
	const resume = async () => {
		const result = await control.run(`resume:${batchId}`, batchId, () =>
			runMergeStep("resume", batchId),
		);
		setConfirming(null);
		if (!result?.answer) return;
		toast.info("Đã khóa lại. Hết giờ chờ, quay lại bấm Hoàn tất.");
	};
	const checkUndo = async () => {
		const result = await control.run(`undo-check:${batchId}`, batchId, () =>
			checkMergeUndo(batchId),
		);
		setUndoCheck(result?.answer ?? null);
	};
	const undo = async (checkId: string) => {
		await control.run(`undo:${batchId}`, batchId, () =>
			undoMerge(batchId, checkId),
		);
		setUndoCheck(null);
	};

	const press: Record<Exclude<OrgMergeAction, "undo">, () => void> = {
		apply: () => setConfirming("apply"),
		cancel: () => setConfirming("cancel"),
		finish: () => void step("finish"),
		"undo-check": () => void checkUndo(),
		release: () => setConfirming("release"),
		resume: () => setConfirming("resume"),
	};
	// Lần đã xem trước được mở lại để đọc số liệu rồi mới xác nhận; còn `undo` chỉ
	// có trong hộp thoại, cạnh kết quả vừa kiểm.
	const shown = (
		["finish", "resume", "apply", "undo-check", "cancel"] as const
	).filter(
		(action) =>
			actions.includes(action) &&
			!(action === "apply" && RECHECK_PHASES.has(phase)),
	);
	// Khi đang chờ, bước chưa bấm được vẫn hiện để biết sắp tới là gì.
	const waitsToFinish =
		(phase === "settling" || phase === "undo-settling") &&
		!actions.includes("finish");
	const stepsPaused =
		phase === "interrupted" || phase === "undo-interrupted"
			? wait !== null
			: false;

	return (
		<Card
			className={cn(
				"flex flex-col gap-4 p-5",
				teacherLocked && "border-2 border-destructive/60",
				isReleased(merge) && "border-2 border-warn/60",
			)}
			data-testid={teacherLocked ? "locked-merge" : "merge-card"}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="min-w-0 font-semibold text-base">
					<MergeRoute merge={merge} />
				</h2>
				<StatusChip tone={view.tone}>{view.chip}</StatusChip>
			</div>

			{teacherLocked && (
				<div className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive-soft px-4 py-3">
					<Lock
						aria-hidden="true"
						className="mt-0.5 size-5 shrink-0 text-destructive"
					/>
					<div className="min-w-0 text-sm">
						<p className="font-semibold">
							{merge.teacherName} đang chỉ xem được, không lưu được gì
						</p>
						<p className="mt-0.5">
							Từ {formatFeedbackDateTime(merge.lockedAt)}. Khóa không tự mở: có
							người bấm tới bước cuối thì giáo viên mới lưu lại được. Học viên
							không bị ảnh hưởng.
						</p>
					</div>
				</div>
			)}

			<div className="flex flex-col gap-1 text-sm">
				<p>{view.happened}</p>
				{view.next && (
					<p>
						<span className="font-medium">Việc tiếp theo:</span> {view.next}
					</p>
				)}
				{!teacherLocked && (
					<p className="text-muted-foreground text-xs">
						{merge.rolledBackAt
							? `Hoàn tác lúc ${formatFeedbackDateTime(merge.rolledBackAt)}`
							: merge.appliedAt
								? `Gộp lúc ${formatFeedbackDateTime(merge.appliedAt)}`
								: `Xem trước lúc ${formatFeedbackDateTime(merge.createdAt)}`}
					</p>
				)}
			</div>

			{merge.release && <ReleasePanel release={merge.release} />}

			{wait && (
				<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
					{wait.due ? (
						<span role="status" className="text-sm">
							Đã hết giờ chờ, đang hỏi lại máy chủ…
						</span>
					) : (
						<>
							<Countdown until={wait.until} now={now} />
							<span className="text-muted-foreground text-sm">
								{wait.label}. Đóng tab này cũng được, mở lại ở máy nào cũng thấy
								đúng chỗ đang dở.
							</span>
						</>
					)}
				</div>
			)}

			{CENTER_WAIT_PHASES.has(phase) && (
				<p className="text-sm">{CENTER_WAIT_NOTE}</p>
			)}

			{UNDONE_LIMITS.phases.has(phase) && (
				<div className="text-sm" data-testid="undone-limits">
					<p className="font-medium">Không trở lại như cũ:</p>
					<Bullets items={UNDONE_LIMITS.items} />
				</div>
			)}

			{problem && (
				<ProblemPanel
					problem={problem}
					control={control}
					takenBack={isTakingBack(phase)}
					onAccept={
						actions.includes("finish")
							? (differences) => void step("finish", differences)
							: undefined
					}
				/>
			)}

			{(shown.length > 0 || waitsToFinish || RECHECK_PHASES.has(phase)) && (
				<div className="flex flex-wrap gap-2">
					{RECHECK_PHASES.has(phase) && (
						<Button
							disabled={control.blocked}
							className="min-h-11 sm:min-h-9"
							onClick={() => onRecheck(merge)}
						>
							Xem trước lại
						</Button>
					)}
					{waitsToFinish && (
						<Button disabled className="min-h-11 sm:min-h-9">
							Hoàn tất
						</Button>
					)}
					{shown.map((action) => (
						<Button
							key={action}
							variant={
								(action === "finish" && !awaitsAccept) ||
								action === "apply" ||
								action === "resume"
									? "default"
									: "outline"
							}
							disabled={control.blocked || stepsPaused}
							className="min-h-11 sm:min-h-9"
							onClick={press[action]}
						>
							{control.running === `${action}:${batchId}`
								? "Đang xử lý…"
								: actionLabel(action, phase)}
						</Button>
					))}
				</div>
			)}

			{actions.includes("release") && (
				<div className="flex flex-col items-start gap-2 border-t pt-4 text-sm">
					<p>
						Đã thử Hoàn tất mà không qua được, còn giáo viên cần làm việc ngay?
						Có thể mở khóa trước rồi đối chiếu sau.
					</p>
					<Button
						variant="outline"
						size="sm"
						disabled={control.blocked}
						className="min-h-11 sm:min-h-8"
						onClick={press.release}
					>
						{control.running === `release:${batchId}`
							? "Đang xử lý…"
							: actionLabel("release", phase)}
					</Button>
				</div>
			)}

			{confirming === "release" && (
				<ReleaseDialog
					teacherName={merge.teacherName}
					targetName={merge.targetName}
					takenBack={isTakingBack(phase)}
					reason={reason}
					busy={busy}
					onReasonChange={setReason}
					onClose={() => setConfirming(null)}
					onConfirm={() => void release()}
				/>
			)}
			{confirming === "resume" && (
				<ResumeDialog
					teacherName={merge.teacherName}
					busy={busy}
					onClose={() => setConfirming(null)}
					onConfirm={() => void resume()}
				/>
			)}
			{confirming === "cancel" && (
				<ConfirmActionDialog
					open
					title={
						phase === "undo-interrupted" ? "Thôi hoàn tác?" : "Hủy lần gộp này?"
					}
					description={
						phase === "undo-interrupted"
							? `Dữ liệu của ${merge.teacherName} tiếp tục ở ${merge.targetName} và giáo viên lưu lại được ngay.`
							: teacherLocked
								? `Chưa có dữ liệu nào thay đổi. ${merge.teacherName} lưu lại được ngay.`
								: "Chưa có dữ liệu nào thay đổi. Bạn có thể xem trước và gộp lại sau."
					}
					confirmLabel={actionLabel("cancel", phase)}
					cancelLabel="Đóng"
					busy={busy}
					onCancel={() => setConfirming(null)}
					onConfirm={() => void step("cancel")}
				/>
			)}
			{confirming === "apply" && (
				<ApplyDialog
					teacherName={merge.teacherName}
					targetName={merge.targetName}
					busy={busy}
					onClose={() => setConfirming(null)}
					onConfirm={() => void step("apply")}
				/>
			)}
			{undoCheck && (
				<UndoDialog
					merge={merge}
					report={undoCheck.report}
					details={undoCheck.details}
					busy={busy}
					onClose={() => setUndoCheck(null)}
					onRecheck={() => void checkUndo()}
					onConfirm={(checkId) => void undo(checkId)}
				/>
			)}
		</Card>
	);
}

/** Nói rõ điều gì đổi với giáo viên trước khi dữ liệu đổi. */
export function ApplyDialog({
	teacherName,
	targetName,
	busy,
	onClose,
	onConfirm,
}: {
	teacherName: string;
	targetName: string;
	busy: boolean;
	onClose: () => void;
	onConfirm: () => void;
}) {
	return (
		<ConfirmActionDialog
			open
			title={`Gộp ${teacherName} vào ${targetName}?`}
			description={`Sau khi bấm, với ${teacherName}:`}
			warning="Hãy báo trước cho giáo viên, và nhờ bộ phận kỹ thuật lưu một mốc khôi phục của cơ sở dữ liệu ngay trước khi bấm."
			confirmLabel="Gộp vào trung tâm"
			busy={busy}
			onCancel={onClose}
			onConfirm={onConfirm}
		>
			<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
				<li>
					<strong className="font-medium">Chỉ xem được, không lưu được</strong>{" "}
					trong ít nhất khoảng 6 phút, cho tới khi bạn quay lại bấm Hoàn tất.
				</li>
				<li>
					Trở thành <strong className="font-medium">giáo viên đứng lớp</strong>:
					chỉ thấy lớp của mình, không còn thấy học phí và doanh thu.
				</li>
				<li>
					Học phí từ nay{" "}
					<strong className="font-medium">vào tài khoản của trung tâm</strong>.
					Tiền chuyển theo mã QR cũ vẫn được khớp vào hóa đơn.
				</li>
				<li>
					<strong className="font-medium">
						Kết nối ứng dụng AI (MCP) bị tắt hẳn.
					</strong>{" "}
					Hoàn tác cũng không bật lại; khi đó giáo viên phải tạo mới.
				</li>
			</ul>
			<p className="text-sm">{CENTER_WAIT_NOTE}</p>
			<p className="text-muted-foreground text-sm">
				Học viên vẫn học và nộp bài bình thường. Bạn hoàn tác được sau này,
				nhưng lớp và nội dung dùng chung tạo sau khi gộp sẽ ở lại trung tâm.
			</p>
		</ConfirmActionDialog>
	);
}
