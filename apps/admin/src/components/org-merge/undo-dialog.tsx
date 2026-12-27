import {
	ORG_MERGE_LOAD_WARNING,
	type OrgMergeState,
	type OrgMergeStudentClasses,
	type OrgMergeUndoCheckResponse,
	type OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import {
	ConfirmActionDialog,
	formatFeedbackTime,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { type ReactNode, useId } from "react";
import { DialogAlert } from "@/components/centers/center-ui";
import {
	Bullets,
	formatCount,
	UndoLinkTable,
	UndoReasonList,
} from "./merge-details";
import { teacherLabel } from "./merge-phase";
import { tableLabel } from "./merge-texts";
import { useNow } from "./use-merge-control";

/** Máy chủ trả tối đa chừng này tên trong mỗi danh sách. */
const NAMES_MAX = 200;

const MOVED_ON =
	"Trạng thái của lần gộp này vừa đổi ở nơi khác. Đóng lại rồi xem trạng thái mới.";

/** Những gì đi theo giáo viên về nơi cũ. */
function comesBack(report: OrgMergeUndoReport): string[] {
	const lines = ["Vai trò cũ và tài khoản nhận học phí cũ của giáo viên."];
	if (report.newRows > 0) {
		lines.push(
			`${formatCount(report.newRows)} dòng dữ liệu tạo sau khi gộp trong các lớp này.`,
		);
	}
	if (report.copies > 0) {
		lines.push(
			`${formatCount(report.copies)} nội dung đang dùng ở cả hai nơi, được sao thêm một bản.`,
		);
	}
	return lines;
}

/** Những gì hoàn tác không đưa về được. */
function staysLost(report: OrgMergeUndoReport): string[] {
	const lines: string[] = [];
	if (report.tokensNotReturned > 0) {
		lines.push(
			`${formatCount(report.tokensNotReturned)} kết nối ứng dụng AI (MCP) đã tắt không bật lại được. Giáo viên phải tạo kết nối mới.`,
		);
	}
	if (report.studentsStaying > 0) {
		lines.push(
			`${formatCount(report.studentsStaying)} học viên cũ của giáo viên nay chỉ còn học ở trung tâm nên ở lại đó.`,
		);
	}
	if (report.historyProfiles > 0) {
		lines.push(
			`${formatCount(report.historyProfiles)} hồ sơ chỉ còn tên được tạo ở nơi học viên không còn học, để điểm danh, bài làm và hóa đơn cũ vẫn có tên.`,
		);
	}
	if (report.creditsNotReturned > 0) {
		lines.push(
			`${formatCount(report.creditsNotReturned)} credit đã tiêu ở trung tâm nên không trả lại.`,
		);
	}
	if (report.oldAccountTransactions > 0) {
		lines.push(
			`${formatCount(report.oldAccountTransactions)} giao dịch, tổng ${formatCount(report.oldAccountAmount)} đ, đã vào tài khoản cũ của giáo viên trong thời gian gộp.`,
		);
	}
	if (report.staysInCenter.length > 0) {
		const items = report.staysInCenter
			.map(({ table, rows }) => `${tableLabel(table)} (${formatCount(rows)})`)
			.join(", ");
		lines.push(
			`Tạo sau khi gộp và dùng chung nên ở lại trung tâm, kể cả khi do giáo viên tạo: ${items}.`,
		);
	}
	return lines;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="flex flex-col gap-2 text-sm">
			<h3 className="font-semibold">{title}</h3>
			{children}
		</section>
	);
}

/** Danh sách tên dài thì cuộn trong khung, và nói rõ khi còn người chưa hiện. */
function NameList({
	title,
	note,
	total,
	shown,
	unit,
	children,
}: {
	title: string;
	note: string;
	/** Tổng số trong báo cáo; `null` khi báo cáo không đếm mục này. */
	total: number | null;
	shown: number;
	unit: string;
	children: ReactNode;
}) {
	const id = useId();
	if (shown === 0 && !total) return null;
	const more = total === null ? 0 : total - shown;
	return (
		<section className="flex flex-col gap-2 text-sm" aria-labelledby={id}>
			<h3 id={id} className="font-semibold">
				{title}
				{total !== null && (
					<span className="font-normal text-muted-foreground tabular-nums">
						{" "}
						({formatCount(total)})
					</span>
				)}
			</h3>
			<p>{note}</p>
			{shown > 0 && (
				<div
					className="max-h-56 shrink-0 overflow-y-auto rounded-lg border"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: vùng cuộn phải tới được bằng bàn phím.
					tabIndex={0}
				>
					<ul className="divide-y">{children}</ul>
				</div>
			)}
			{more > 0 && (
				<p className="text-muted-foreground">
					Còn {formatCount(more)} {unit} nữa chưa hiện ở đây.
				</p>
			)}
			{total === null && shown >= NAMES_MAX && (
				<p className="text-muted-foreground">
					Chỉ hiện {formatCount(NAMES_MAX)} {unit} đầu tiên, có thể còn nữa. Xử
					lý xong rồi kiểm tra lại.
				</p>
			)}
		</section>
	);
}

const personKey = (index: number): string => `person-${index}`;

/** Từng học viên, và lớp nào của họ về cùng giáo viên. */
function people(rows: readonly OrgMergeStudentClasses[]) {
	return rows.map(({ name, classes }, index) => (
		<li key={personKey(index)} className="px-3 py-2">
			<p className="break-words font-medium">{name}</p>
			<ul className="mt-0.5 text-muted-foreground text-xs">
				{classes.map((item, place) => (
					<li key={personKey(place)} className="break-words">
						{item.name}:{" "}
						<span className="text-foreground">
							{item.returns ? "về cùng giáo viên" : "ở lại trung tâm"}
						</span>
					</li>
				))}
			</ul>
		</li>
	));
}

/**
 * Kết quả kiểm tra trước khi hoàn tác. Hoặc nêu những việc phải làm trước, hoặc
 * hỏi lại với đúng số liệu vừa kiểm.
 */
export function UndoDialog({
	merge,
	checked,
	busy,
	onClose,
	onRecheck,
	onConfirm,
}: {
	/** Trạng thái mới nhất trong danh sách, có thể do người khác vừa đổi. */
	merge: OrgMergeState;
	/** Đúng câu trả lời đã sinh ra những gì đang hiện trong hộp thoại. */
	checked: OrgMergeUndoCheckResponse;
	busy: boolean;
	onClose: () => void;
	onRecheck: () => void;
	onConfirm: (checkId: string) => void;
}) {
	const now = useNow(true);
	const { report, details } = checked;
	// Mã phải là của chính báo cáo này. `state` được đọc sau báo cáo, nên cả nó lẫn danh
	// sách đều có thể mang lần kiểm tra của người khác; gửi mã đó là đồng ý với một báo
	// cáo chưa đọc.
	const { check } = checked;
	const inBoth = details.studentsInBothPlaces;
	// Chỉ báo trước, không chặn: chạy quá lâu thì cả lượt bị bỏ và chưa có gì đổi.
	const warning =
		report.takeBackLoad > report.maxTakeBackLoad
			? ORG_MERGE_LOAD_WARNING
			: undefined;
	// Trong lúc chờ câu trả lời thì danh sách đổi vì chính bước vừa bấm.
	const movedOn = !busy && !merge.actions.includes("undo-check");
	const replaced = !busy && merge.check?.checkId !== check?.checkId;
	if (report.state === "manual") {
		return (
			<ConfirmActionDialog
				open
				title="Chưa hoàn tác được"
				description="Cần xử lý các việc sau trước. Chưa có dữ liệu nào thay đổi."
				warning={warning}
				confirmLabel="Kiểm tra lại"
				cancelLabel="Đóng"
				busy={busy}
				onCancel={onClose}
				onConfirm={movedOn ? undefined : onRecheck}
			>
				<UndoReasonList reasons={report.reasons} />
				<UndoLinkTable links={report.links} />
				<NameList
					title="Học viên đang học ở cả hai bên"
					note="Lớp của từng người, để biết gỡ khỏi lớp nào."
					total={null}
					shown={inBoth.length}
					unit="học viên"
				>
					{people(inBoth)}
				</NameList>
				{movedOn && <DialogAlert>{MOVED_ON}</DialogAlert>}
			</ConfirmActionDialog>
		);
	}
	const usable =
		check !== null &&
		!replaced &&
		(busy || merge.actions.includes("undo")) &&
		Date.parse(check.expiresAt) > now;
	const lost = staysLost(report);
	return (
		<ConfirmActionDialog
			open
			title={`Trả dữ liệu về cho ${merge.teacherName}?`}
			description={`Lớp, học viên và học liệu của ${teacherLabel(merge)} rời ${merge.targetName} và về lại không gian riêng.`}
			warning={warning}
			confirmLabel={usable ? "Hoàn tác" : "Kiểm tra lại"}
			confirmVariant={usable ? "destructive" : "default"}
			cancelLabel={movedOn ? "Đóng" : undefined}
			busy={busy}
			onCancel={onClose}
			onConfirm={
				movedOn
					? undefined
					: () => (usable ? onConfirm(check.checkId) : onRecheck())
			}
		>
			<Bullets
				items={[
					"Giáo viên chỉ xem được, không lưu được gì trong ít nhất khoảng 6 phút, cho tới khi bạn bấm Hoàn tất.",
					"Đã bấm thì phải làm tới cùng, không quay lại giữa chừng được.",
					"Cho tới lúc đó, cả trung tâm không dùng được nút Đã nhận trên hóa đơn; tiền đã thu thì ghi bằng nút Thu ở trang Công nợ.",
				]}
			/>
			<Section title="Về cùng giáo viên">
				<Bullets items={comesBack(report)} />
			</Section>
			{lost.length > 0 && (
				<Section title="Không trở lại như cũ">
					<Bullets items={lost} />
				</Section>
			)}
			<NameList
				title="Học viên mới rời trung tâm"
				note="Những người này vào học sau khi gộp và sẽ đi cùng lớp của giáo viên."
				total={report.leavingStudents}
				shown={details.leavingStudents.length}
				unit="học viên"
			>
				{people(details.leavingStudents)}
			</NameList>
			<NameList
				title="Hóa đơn chưa thu đủ"
				note="Mã QR đã gửi dẫn về tài khoản của trung tâm. Sau khi hoàn tác, giáo viên phải gửi mã QR mới cho phụ huynh."
				total={report.openInvoices}
				shown={details.openInvoices.length}
				unit="hóa đơn"
			>
				{details.openInvoices.map(({ studentName, amountDue }, index) => (
					<li
						key={personKey(index)}
						className="flex items-baseline justify-between gap-3 px-3 py-2"
					>
						<span className="min-w-0 break-words font-medium">
							{studentName || "Học viên"}
						</span>
						<span className="shrink-0 tabular-nums">
							còn {formatCount(amountDue)} đ
						</span>
					</li>
				))}
			</NameList>
			{usable ? (
				<p className="text-muted-foreground text-xs">
					Kết quả kiểm tra dùng được tới {formatFeedbackTime(check.expiresAt)}.
				</p>
			) : (
				<DialogAlert>
					{movedOn
						? MOVED_ON
						: replaced
							? "Có người vừa kiểm tra lại ở nơi khác, nên danh sách bạn đang đọc không còn là mới nhất. Hãy kiểm tra lại rồi đọc danh sách mới trước khi hoàn tác."
							: "Kết quả kiểm tra này đã cũ. Hãy kiểm tra lại trước khi hoàn tác."}
				</DialogAlert>
			)}
		</ConfirmActionDialog>
	);
}
