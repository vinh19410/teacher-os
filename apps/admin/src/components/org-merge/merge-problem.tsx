import type {
	OrgMergeDifference,
	OrgMergeLateRows,
} from "@teacher-os/api/org-merge-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { useState } from "react";
import { canConfirm, differenceFix, differenceText } from "./difference-texts";
import {
	BlockerList,
	CountTable,
	checkboxClass,
	ReferenceTable,
	TechnicalName,
	UndoLinkTable,
	UndoReasonList,
} from "./merge-details";
import { referenceLabel } from "./merge-texts";
import type { MergeControl, MergeProblem } from "./use-merge-control";

function DifferenceTable({
	caption,
	differences,
	fixOf,
}: {
	caption: string;
	differences: OrgMergeDifference[];
	fixOf?: (check: string) => string | null;
}) {
	return (
		<CountTable
			caption={caption}
			headers={["Chỗ lệch", "Lệch"]}
			rows={differences.map((difference) => {
				const { what, value } = differenceText(difference);
				const fix = fixOf?.(difference.check);
				return {
					key: difference.check,
					name: (
						<>
							<TechnicalName label={what} raw={difference.check} />
							{fix && (
								<p className="mt-1">
									<span className="font-medium">Cách xử lý:</span> {fix}
								</p>
							)}
						</>
					),
					counts: [value],
				};
			})}
		/>
	);
}

/** Chỗ lệch mà máy chủ không cho xác nhận: phải kiểm tra và sửa trước. */
function DamagedPart({
	differences,
	takenBack,
}: {
	differences: OrgMergeDifference[];
	takenBack: boolean;
}) {
	const fixOf = (check: string) => differenceFix(check, takenBack);
	const unexplained = differences.filter(({ check }) => !fixOf(check)).length;
	return (
		<div className="flex flex-col gap-2" data-testid="merge-damaged">
			<p>
				<span className="font-medium">Không xác nhận được:</span> các chỗ dưới
				đây phải sửa xong trước.{" "}
				{unexplained > 0 &&
					(unexplained < differences.length
						? "Chỗ nào không ghi cách xử lý thì gửi bảng này cho bộ phận kỹ thuật. "
						: "Gửi bảng này cho bộ phận kỹ thuật để họ kiểm tra và sửa. ")}
				Sửa xong, bấm Hoàn tất để đối chiếu lại. Từ giờ tới lúc đó giáo viên vẫn
				bị khóa.
			</p>
			<DifferenceTable
				caption="Chỗ lệch phải sửa trước"
				differences={differences}
				fixOf={fixOf}
			/>
		</div>
	);
}

/** Ai có thể đã tự đổi dữ liệu, tùy dữ liệu đang nằm ở đâu. */
const CHANGED_BY = {
	center: {
		cause: "Có thể do người của trung tâm tự thêm, sửa hoặc xóa trong lúc chờ:",
		ask: "hỏi lại chủ trung tâm, và cả giáo viên nếu đã từng mở khóa,",
		confirmed: "người của trung tâm",
	},
	// Nơi cũ chỉ có giáo viên, và giáo viên chỉ sửa được sau khi được mở khóa. Học
	// viên thì vẫn xóa được file ghi âm của bài chưa nộp.
	teacher: {
		cause:
			"Có thể do giáo viên tự thêm, sửa hoặc xóa sau khi được mở khóa, hoặc do học viên xóa file ghi âm:",
		ask: "hỏi lại giáo viên",
		confirmed: "giáo viên hoặc học viên",
	},
} as const;

/**
 * Chỗ lệch có thể do người dùng tự sửa trong lúc chờ. Chỉ xác nhận được khi
 * không còn chỗ nào phải sửa, và luôn xác nhận đúng những con số đang hiện.
 */
function ChangedPart({
	differences,
	takenBack,
	disabled,
	onAccept,
}: {
	differences: OrgMergeDifference[];
	takenBack: boolean;
	disabled: boolean;
	/** Không có khi còn chỗ phải sửa trước. */
	onAccept?: () => void;
}) {
	const [read, setRead] = useState<ReadonlySet<string>>(new Set());
	const { cause, ask, confirmed } =
		CHANGED_BY[takenBack ? "teacher" : "center"];
	const toggle = (check: string) =>
		setRead((current) => {
			const next = new Set(current);
			if (!next.delete(check)) next.add(check);
			return next;
		});
	return (
		<div className="flex flex-col gap-3" data-testid="merge-changed">
			<p>
				<span className="font-medium">{cause}</span> {ask} về từng dòng dưới
				đây.{" "}
				{onAccept
					? `Đánh dấu một dòng là xác nhận thay đổi đó do ${confirmed} làm. Dòng nào không ai làm thì đừng đánh dấu, hãy gửi danh sách này cho bộ phận kỹ thuật.`
					: "Xác nhận được phần này sau khi các chỗ ở trên đã sửa xong."}
			</p>
			<ul className="flex flex-col divide-y rounded-lg border bg-card">
				{differences.map((difference) => {
					const { check } = difference;
					const { what, value } = differenceText(difference);
					const text = (
						<span className="min-w-0 flex-1">
							<TechnicalName label={what} raw={check} />
							<span className="mt-1 block font-medium tabular-nums">
								{value}
							</span>
						</span>
					);
					return (
						<li key={check} className="px-3 py-2.5">
							{onAccept ? (
								<label className="flex cursor-pointer items-start gap-3">
									<input
										type="checkbox"
										className={checkboxClass}
										checked={read.has(check)}
										disabled={disabled}
										onChange={() => toggle(check)}
									/>
									{text}
								</label>
							) : (
								text
							)}
						</li>
					);
				})}
			</ul>
			{onAccept && (
				<Button
					disabled={disabled || read.size < differences.length}
					className="min-h-11 self-start sm:min-h-9"
					onClick={onAccept}
				>
					Xác nhận và hoàn tất
				</Button>
			)}
		</div>
	);
}

function LateRowsPart({ lateRows }: { lateRows: OrgMergeLateRows[] }) {
	return (
		<div className="flex flex-col gap-2" data-testid="merge-late-rows">
			<p>
				Các dòng dưới đây được ghi muộn, trong lúc dữ liệu đang chuyển. Phải sửa
				xong chúng rồi mới hoàn tất được: gửi danh sách này cho bộ phận kỹ
				thuật, chờ họ báo xong rồi bấm Hoàn tất.
			</p>
			<ul className="flex flex-col divide-y rounded-lg border bg-card">
				{lateRows.map(({ table, rows, ids }) => (
					<li key={table} className="flex flex-col gap-1.5 px-3 py-2.5">
						<div className="flex items-start justify-between gap-3">
							<div className="min-w-0">
								<TechnicalName
									label={
										table.includes(".")
											? `Liên kết sẽ bị cắt: ${referenceLabel(table)}`
											: referenceLabel(table)
									}
									raw={table}
								/>
							</div>
							<span className="shrink-0 tabular-nums">
								{rows.toLocaleString("vi-VN")} dòng
							</span>
						</div>
						{ids.length > 0 && (
							<div className="text-muted-foreground text-xs">
								Mã dòng:
								<ul className="mt-1 flex flex-col gap-0.5">
									{ids.map((id) => (
										<li key={id}>
											<code className="break-all">{id}</code>
										</li>
									))}
								</ul>
								{rows > ids.length && (
									<p className="mt-1">
										và {(rows - ids.length).toLocaleString("vi-VN")} dòng nữa
									</p>
								)}
							</div>
						)}
					</li>
				))}
			</ul>
		</div>
	);
}

/** Lời báo khi một bước chưa xong, kèm mọi thứ cần để xử lý. */
export function ProblemPanel({
	problem,
	control,
	takenBack = false,
	onAccept,
}: {
	problem: MergeProblem;
	control: MergeControl;
	/** Dữ liệu đã trả về nơi cũ, không phải đang ở trung tâm. */
	takenBack?: boolean;
	/** Hoàn tất với đúng các thay đổi vừa đọc; chỉ có khi bước đó đang mở. */
	onAccept?: (differences: OrgMergeDifference[]) => void;
}) {
	const { differences = [], lateRows = [], mergeReport, undoReport } = problem;
	const damaged = differences.filter((difference) => !canConfirm(difference));
	const changed = differences.filter(canConfirm);
	return (
		<div
			ref={control.problemRef}
			tabIndex={-1}
			className="flex flex-col gap-3 rounded-lg border border-warn/50 bg-warn-soft px-4 py-3 text-sm outline-none focus-visible:shadow-[var(--focus-ring)]"
			data-testid="merge-problem"
		>
			<p role="alert" className="font-medium">
				{problem.message}
				{problem.note && <span className="mt-1 block">{problem.note}</span>}
			</p>
			{control.unsure && (
				<Button
					variant="outline"
					size="sm"
					className="self-start"
					disabled={control.query.isFetching}
					onClick={() =>
						void control.reload().then(() => control.land(problem.batchId))
					}
				>
					{control.query.isFetching ? "Đang tải lại…" : "Tải lại trạng thái"}
				</Button>
			)}
			{mergeReport && (
				<>
					<BlockerList blockers={mergeReport.blockers} />
					<ReferenceTable report={mergeReport} />
				</>
			)}
			{undoReport && (
				<>
					<UndoReasonList reasons={undoReport.reasons} />
					<UndoLinkTable links={undoReport.links} />
				</>
			)}
			{lateRows.length > 0 && <LateRowsPart lateRows={lateRows} />}
			{damaged.length > 0 && (
				<DamagedPart differences={damaged} takenBack={takenBack} />
			)}
			{changed.length > 0 && (
				<ChangedPart
					// Dòng khác đi, kể cả khi số vẫn thế, thì phải đọc và đánh dấu lại.
					key={JSON.stringify(changed)}
					differences={changed}
					takenBack={takenBack}
					disabled={control.blocked}
					onAccept={
						onAccept && damaged.length === 0
							? () => onAccept(changed)
							: undefined
					}
				/>
			)}
		</div>
	);
}
