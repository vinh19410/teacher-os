import {
	ORG_MERGE_BLOCKER_MESSAGES,
	ORG_MERGE_REFERENCE_HEADINGS,
	ORG_MERGE_UNDO_MESSAGES,
	type OrgMergeBlockerCode,
	type OrgMergeDryRun,
	type OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import {
	ASK_SUPPORT,
	BLOCKER_SOLUTIONS,
	COLLISION_TEXTS,
	type ListedNotice,
	MAIN_TABLES,
	NOTICE_TEXTS,
	PRIVATE_NOTICES,
	referenceLabel,
	tableLabel,
	UNDO_SOLUTIONS,
} from "./merge-texts";

const numberFormat = new Intl.NumberFormat("vi-VN");
export const formatCount = (value: number): string =>
	numberFormat.format(value);

export const checkboxClass =
	"mt-0.5 size-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Lý do chưa hoàn tác được có thể là lý do riêng, hoặc một lý do chặn gộp. */
const REASON_MESSAGES = {
	...ORG_MERGE_BLOCKER_MESSAGES,
	...ORG_MERGE_UNDO_MESSAGES,
};
const REASON_SOLUTIONS: Record<string, string> = {
	...BLOCKER_SOLUTIONS,
	...UNDO_SOLUTIONS,
};

/** Một việc phải làm: chuyện gì đang vướng, rồi cách giải quyết. */
function TaskItem({
	message,
	count,
	unit,
	solution,
	action,
}: {
	message: string;
	count: number;
	/** Nói rõ con số là gì khi nó không phải số chỗ phải xử lý. */
	unit?: (count: string) => string;
	solution: string;
	action?: ReactNode;
}) {
	return (
		<li className="rounded-lg border bg-card px-3 py-2.5 text-sm">
			<p className="font-medium">
				{message}
				{count > 1 && (
					<span className="font-normal text-muted-foreground tabular-nums">
						{" "}
						({unit?.(formatCount(count)) ?? formatCount(count)})
					</span>
				)}
			</p>
			<p className="mt-1 text-muted-foreground">
				<span className="font-medium text-foreground">Cách xử lý:</span>{" "}
				{solution}
			</p>
			{action && <div className="mt-2">{action}</div>}
		</li>
	);
}

export function BlockerList({
	blockers,
	actions = {},
}: {
	blockers: OrgMergeDryRun["blockers"];
	/** Nút dẫn thẳng tới chỗ xử lý, cho lý do nào có chỗ đó. */
	actions?: Partial<Record<OrgMergeBlockerCode, ReactNode>>;
}) {
	return (
		<ul className="flex flex-col gap-2" data-testid="merge-blockers">
			{blockers.map(({ code, count }) => (
				<TaskItem
					key={code}
					message={ORG_MERGE_BLOCKER_MESSAGES[code]}
					count={count}
					unit={
						code === "TOO_MANY_ROWS"
							? (over) => `vượt khoảng ${over} dòng`
							: undefined
					}
					solution={BLOCKER_SOLUTIONS[code]}
					action={actions[code]}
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
					message={REASON_MESSAGES[code]}
					count={count}
					solution={REASON_SOLUTIONS[code] ?? ASK_SUPPORT}
				/>
			))}
		</ul>
	);
}

/**
 * Bảng nhỏ, cuộn ngang được trong khung hẹp. Chỉ số đứng riêng mới giữ một dòng; con
 * số kèm chữ thì xuống dòng, nếu không cột đó bị đẩy ra khỏi màn hình điện thoại.
 */
export function CountTable({
	caption,
	headers,
	rows,
}: {
	caption: string;
	headers: string[];
	rows: { key: string; name: ReactNode; counts: (number | string)[] }[];
}) {
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: vùng cuộn ngang phải tới được bằng bàn phím.
		<div className="overflow-x-auto rounded-lg border bg-card" tabIndex={0}>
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
									className={cn(
										"px-3 py-2 text-right tabular-nums",
										typeof value === "number" && "whitespace-nowrap",
									)}
								>
									{typeof value === "number" ? formatCount(value) : value}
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
export function TechnicalName({ label, raw }: { label: string; raw: string }) {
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
			caption="Bảng tham chiếu"
			headers={[
				"Mục",
				ORG_MERGE_REFERENCE_HEADINGS.intoCenter,
				ORG_MERGE_REFERENCE_HEADINGS.fromCenter,
				"Phải ở lại",
			]}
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

export function Bullets({ items }: { items: string[] }) {
	return (
		<ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
			{items.map((item) => (
				<li key={item}>{item}</li>
			))}
		</ul>
	);
}

const noticeKeys = Object.keys(NOTICE_TEXTS) as ListedNotice[];

/** Cái gì chuyển, cái gì ở lại, và những thay đổi người duyệt cần biết. */
export function MergeSummary({ report }: { report: OrgMergeDryRun }) {
	const { openInvoices, openInvoiceAmount } = report.notices;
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
									{table === "invoice" && openInvoices > 0 && (
										<span className="block">
											{formatCount(openInvoices)} chưa thu đủ, còn nợ{" "}
											<span className="whitespace-nowrap">
												{formatCount(openInvoiceAmount)} đ
											</span>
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
