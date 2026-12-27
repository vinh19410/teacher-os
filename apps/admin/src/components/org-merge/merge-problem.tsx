import type {
	OrgMergeDifference,
	OrgMergeLateRows,
} from "@teacher-os/api/org-merge-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { useState } from "react";
import { differenceText } from "./difference-texts";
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
}: {
	caption: string;
	differences: OrgMergeDifference[];
}) {
	return (
		<CountTable
			caption={caption}
			headers={["Chỗ lệch", "Lệch"]}
			rows={differences.map((difference) => {
				const { what, value } = differenceText(difference);
				return {
					key: difference.check,
					name: <TechnicalName label={what} raw={difference.check} />,
					counts: [value],
				};
			})}
		/>
	);
}

/** Chỗ lệch không ai xác nhận được: dữ liệu hỏng, phải sửa trước. */
function DamagedPart({ differences }: { differences: OrgMergeDifference[] }) {
	return (
		<div className="flex flex-col gap-2" data-testid="merge-damaged">
			<p>
				<span className="font-medium">Không xác nhận được:</span> các chỗ dưới
				đây là dữ liệu sai, không phải do người dùng tự sửa. Gửi bảng này cho bộ
				phận kỹ thuật. Sau khi họ sửa xong, bấm Hoàn tất để đối chiếu lại. Từ
				giờ tới lúc đó giáo viên vẫn bị khóa.
			</p>
			<DifferenceTable
				caption="Chỗ lệch phải sửa trước"
				differences={differences}
			/>
		</div>
	);
}

/**
 * Chỗ lệch có thể do người của trung tâm tự sửa trong lúc chờ. Chỉ xác nhận được khi
 * không còn chỗ nào hỏng, và luôn xác nhận đúng những con số đang hiện.
 */
function ChangedPart({
	differences,
	disabled,
	onAccept,
}: {
	differences: OrgMergeDifference[];
	disabled: boolean;
	/** Không có khi còn chỗ phải sửa trước. */
	onAccept?: () => void;
}) {
	const [read, setRead] = useState(false);
	return (
		<div className="flex flex-col gap-3" data-testid="merge-changed">
			<p>
				<span className="font-medium">
					Có thể do người của trung tâm tự sửa hoặc xóa trong lúc chờ:
				</span>{" "}
				hỏi lại chủ trung tâm về từng dòng dưới đây.{" "}
				{onAccept
					? "Đúng là họ đã làm thì xác nhận để đi tiếp. Không ai làm thì đừng xác nhận, hãy gửi bảng này cho bộ phận kỹ thuật."
					: "Xác nhận được phần này sau khi các chỗ sai ở trên đã sửa xong."}
			</p>
			<DifferenceTable
				caption="Thay đổi trong lúc chờ"
				differences={differences}
			/>
			{onAccept && (
				<>
					<label className="flex cursor-pointer items-start gap-3">
						<input
							type="checkbox"
							className={checkboxClass}
							checked={read}
							disabled={disabled}
							onChange={(event) => setRead(event.target.checked)}
						/>
						<span>
							Tôi đã đọc và xác nhận{" "}
							{differences.length === 1
								? "thay đổi trên"
								: `cả ${differences.length} thay đổi trên`}{" "}
							là do người của trung tâm làm.
						</span>
					</label>
					<Button
						disabled={disabled || !read}
						className="min-h-11 self-start sm:min-h-9"
						onClick={onAccept}
					>
						Xác nhận và hoàn tất
					</Button>
				</>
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
	onAccept,
}: {
	problem: MergeProblem;
	control: MergeControl;
	/** Hoàn tất với đúng các thay đổi vừa đọc; chỉ có khi bước đó đang mở. */
	onAccept?: (differences: OrgMergeDifference[]) => void;
}) {
	const { differences = [], lateRows = [], mergeReport, undoReport } = problem;
	const damaged = differences.filter(({ acceptable }) => !acceptable);
	const changed = differences.filter(({ acceptable }) => acceptable);
	return (
		<div
			className="flex flex-col gap-3 rounded-lg border border-warn/50 bg-warn-soft px-4 py-3 text-sm"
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
					onClick={() => void control.reload()}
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
			{damaged.length > 0 && <DamagedPart differences={damaged} />}
			{changed.length > 0 && (
				<ChangedPart
					// Số khác đi thì phải đọc và đánh dấu lại từ đầu.
					key={changed.map(({ check, rows }) => `${check}=${rows}`).join()}
					differences={changed}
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
