import {
	ORG_MERGE_BLOCKER_MESSAGES,
	ORG_MERGE_UNDO_MESSAGES,
	type OrgMergeBlockerCode,
	type OrgMergeDryRun,
	type OrgMergeNotices,
	type OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import type { ReactNode } from "react";
import {
	BLOCKER_SOLUTIONS,
	COLLISION_TEXTS,
	differenceLabel,
	MAIN_TABLES,
	NOTICE_TEXTS,
	PRIVATE_NOTICES,
	referenceLabel,
	tableLabel,
	UNDO_SOLUTIONS,
} from "./merge-texts";
import type { MergeControl, MergeProblem } from "./use-merge-control";

const numberFormat = new Intl.NumberFormat("vi-VN");
export const formatCount = (value: number): string =>
	numberFormat.format(value);

const isUndoCode = (code: string): code is keyof typeof UNDO_SOLUTIONS =>
	code in UNDO_SOLUTIONS;

/** Một việc phải làm: chuyện gì đang vướng, rồi cách giải quyết. */
function TaskItem({
	message,
	count,
	solution,
}: {
	message: string;
	count: number;
	solution: string;
}) {
	return (
		<li className="rounded-lg border bg-card px-3 py-2.5 text-sm">
			<p className="font-medium">
				{message}
				{count > 1 && (
					<span className="font-normal text-muted-foreground tabular-nums">
						{" "}
						({formatCount(count)})
					</span>
				)}
			</p>
			<p className="mt-1 text-muted-foreground">
				<span className="font-medium text-foreground">Cách xử lý:</span>{" "}
				{solution}
			</p>
		</li>
	);
}

export function BlockerList({
	blockers,
}: {
	blockers: OrgMergeDryRun["blockers"];
}) {
	return (
		<ul className="flex flex-col gap-2" data-testid="merge-blockers">
			{blockers.map(({ code, count }) => (
				<TaskItem
					key={code}
					message={ORG_MERGE_BLOCKER_MESSAGES[code]}
					count={count}
					solution={BLOCKER_SOLUTIONS[code]}
				/>
			))}
		</ul>
	);
}

export function UndoReasonList({
	reasons,
}: {
	reasons: OrgMergeUndoReport["reasons"];
}) {
	return (
		<ul className="flex flex-col gap-2" data-testid="undo-reasons">
			{reasons.map(({ code, count }) => (
				<TaskItem
					key={code}
					message={
						isUndoCode(code)
							? ORG_MERGE_UNDO_MESSAGES[code]
							: ORG_MERGE_BLOCKER_MESSAGES[code as OrgMergeBlockerCode]
					}
					count={count}
					solution={
						isUndoCode(code)
							? UNDO_SOLUTIONS[code]
							: BLOCKER_SOLUTIONS[code as OrgMergeBlockerCode]
					}
				/>
			))}
		</ul>
	);
}

/** Bảng số nhỏ, cuộn ngang được trong khung hẹp. */
function CountTable({
	caption,
	headers,
	rows,
}: {
	caption: string;
	headers: string[];
	rows: { key: string; name: ReactNode; counts: number[] }[];
}) {
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: vùng cuộn ngang phải tới được bằng bàn phím.
		<div className="overflow-x-auto rounded-lg border" tabIndex={0}>
			<table className="w-full text-sm">
				<caption className="sr-only">{caption}</caption>
				<thead className="bg-muted/50 text-muted-foreground text-xs">
					<tr>
						{headers.map((header, index) => (
							<th
								key={header}
								scope="col"
								className={`px-3 py-2 font-medium ${index === 0 ? "text-left" : "text-right"}`}
							>
								{header}
							</th>
						))}
					</tr>
				</thead>
				<tbody className="divide-y">
					{rows.map(({ key, name, counts }) => (
						<tr key={key}>
							<th scope="row" className="px-3 py-2 text-left font-normal">
								{name}
							</th>
							{counts.map((value, index) => (
								<td
									key={headers[index + 1]}
									className="px-3 py-2 text-right tabular-nums"
								>
									{formatCount(value)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** Tên đọc được kèm tên gốc, vì phần này được gửi cho bộ phận kỹ thuật. */
function TechnicalName({ label, raw }: { label: string; raw: string }) {
	return (
		<>
			{label}
			<code className="block break-all text-muted-foreground text-xs">
				{raw}
			</code>
		</>
	);
}

const LINK_CODES: ReadonlySet<OrgMergeBlockerCode> = new Set([
	"LINKED_WITH_CENTER",
	"REFERENCES_LEFT_BEHIND",
]);

export function ReferenceTable({ report }: { report: OrgMergeDryRun }) {
	const wanted = report.blockers.some(({ code }) => LINK_CODES.has(code));
	const rows = report.references.filter(
		(r) => r.leftBehind + r.intoCenter + r.fromCenter > 0,
	);
	if (!wanted || rows.length === 0) return null;
	return (
		<CountTable
			caption="Các mục đang nối với nhau"
			headers={["Mục", "Nối vào trung tâm", "Trung tâm nối vào", "Phải ở lại"]}
			rows={rows.map((r) => ({
				key: r.column,
				name: <TechnicalName label={referenceLabel(r.column)} raw={r.column} />,
				counts: [r.intoCenter, r.fromCenter, r.leftBehind],
			}))}
		/>
	);
}

export function UndoLinkTable({
	links,
}: {
	links: OrgMergeUndoReport["links"];
}) {
	if (links.length === 0) return null;
	return (
		<CountTable
			caption="Các mục đang nối hai phần"
			headers={["Mục", "Số dòng"]}
			rows={links.map(({ reference, rows }) => ({
				key: reference,
				name: (
					<TechnicalName label={referenceLabel(reference)} raw={reference} />
				),
				counts: [rows],
			}))}
		/>
	);
}

function DifferenceTable({
	differences,
}: {
	differences: NonNullable<MergeProblem["differences"]>;
}) {
	return (
		<CountTable
			caption="Chỗ lệch khi đối chiếu"
			headers={["Chỗ lệch", "Số dòng"]}
			rows={differences.map(({ check, rows }) => ({
				key: check,
				name: <TechnicalName label={differenceLabel(check)} raw={check} />,
				counts: [rows],
			}))}
		/>
	);
}

/** Lời báo khi một bước chưa xong, kèm mọi thứ cần để xử lý. */
export function ProblemPanel({
	problem,
	control,
}: {
	problem: MergeProblem;
	control: MergeControl;
}) {
	const { differences = [], mergeReport, undoReport } = problem;
	return (
		<div
			className="flex flex-col gap-3 rounded-lg border border-warn/50 bg-warn-soft px-4 py-3 text-sm"
			data-testid="merge-problem"
		>
			<p role="alert" className="font-medium">
				{problem.message}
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
			{differences.length > 0 && (
				<>
					<p>
						Gửi bảng này cho bộ phận kỹ thuật. Sau khi họ sửa xong, bấm Hoàn tất
						để đối chiếu lại.
					</p>
					<DifferenceTable differences={differences} />
				</>
			)}
		</div>
	);
}

function Bullets({ items }: { items: string[] }) {
	return (
		<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
			{items.map((item) => (
				<li key={item}>{item}</li>
			))}
		</ul>
	);
}

const noticeKeys = Object.keys(NOTICE_TEXTS) as (keyof OrgMergeNotices)[];

/** Cái gì chuyển, cái gì ở lại, và những thay đổi người duyệt cần biết. */
export function MergeSummary({ report }: { report: OrgMergeDryRun }) {
	const rows = new Map(report.tables.map((row) => [row.table, row]));
	const main = MAIN_TABLES.flatMap((table) => rows.get(table) ?? []);
	const rest = report.tables.filter(
		({ table }) => !(MAIN_TABLES as readonly string[]).includes(table),
	);
	const movedRest = rest.reduce((total, row) => total + row.moves, 0);
	const notices = noticeKeys.filter(
		(key) => report.notices[key] > 0 && !PRIVATE_NOTICES.has(key),
	);
	const privateItems = noticeKeys.filter(
		(key) => report.notices[key] > 0 && PRIVATE_NOTICES.has(key),
	);
	return (
		<div className="flex flex-col gap-5" data-testid="merge-summary">
			<section className="flex flex-col gap-2">
				<h3 className="font-semibold text-sm">Chuyển sang trung tâm</h3>
				{main.length > 0 ? (
					<dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
						{main.map(({ table, moves, stays }) => (
							<div
								key={table}
								className="flex min-w-0 flex-col-reverse justify-end"
							>
								<dt className="text-muted-foreground text-xs">
									{tableLabel(table)}
									{stays > 0 && (
										<span className="block">
											{formatCount(stays)}{" "}
											{table === "student" ? "hồ sơ cũ ở lại" : "ở lại"}
										</span>
									)}
								</dt>
								<dd className="font-semibold text-lg tabular-nums">
									{formatCount(moves)}
								</dd>
							</div>
						))}
					</dl>
				) : (
					<p className="text-muted-foreground text-sm">
						Giáo viên này chưa có lớp, học viên hay học liệu nào.
					</p>
				)}
				{movedRest > 0 && (
					<p className="text-muted-foreground text-sm">
						Cùng {formatCount(movedRest)} dòng dữ liệu đi kèm như buổi học, điểm
						danh, bài làm và lượt ôn từ.
					</p>
				)}
			</section>

			<section className="flex flex-col gap-2">
				<h3 className="font-semibold text-sm">Ở lại nơi cũ</h3>
				<p className="text-sm">
					Sổ credit cũ, bài kiểm tra đầu vào của giáo viên, báo cáo tuần đã gửi,
					các mẫu mặc định chưa sửa và bài mẫu của màn chấm. Số dư credit vẫn
					chuyển sang trung tâm. Nơi cũ được giữ lại để hoàn tác được.
				</p>
			</section>

			{privateItems.length > 0 && (
				<section className="flex flex-col gap-2">
					<h3 className="font-semibold text-sm">Vẫn là của riêng giáo viên</h3>
					<p className="text-sm">
						Chủ trung tâm thấy và có thể đưa vào kho chung; giáo viên khác không
						thấy.
					</p>
					<Bullets
						items={privateItems.map((key) =>
							NOTICE_TEXTS[key](report.notices[key]),
						)}
					/>
				</section>
			)}

			{(notices.length > 0 || report.collisions.length > 0) && (
				<section className="flex flex-col gap-2">
					<h3 className="font-semibold text-sm">Cần biết trước</h3>
					<Bullets
						items={[
							...notices.map((key) => NOTICE_TEXTS[key](report.notices[key])),
							...report.collisions
								.filter(({ resolution }) => resolution !== "block")
								.map(({ resolution, rows: count }) =>
									COLLISION_TEXTS[resolution](count),
								),
						]}
					/>
				</section>
			)}

			{report.tables.length > 0 && (
				<details className="group text-sm">
					<summary className="w-fit cursor-pointer rounded-sm text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:shadow-[var(--focus-ring)]">
						Số dòng của từng loại dữ liệu
					</summary>
					<div className="mt-3">
						<CountTable
							caption="Số dòng chuyển đi và ở lại"
							headers={["Dữ liệu", "Chuyển", "Ở lại"]}
							rows={report.tables.map(({ table, moves, stays }) => ({
								key: table,
								name: tableLabel(table),
								counts: [moves, stays],
							}))}
						/>
					</div>
				</details>
			)}
		</div>
	);
}
