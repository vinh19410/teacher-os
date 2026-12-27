import {
	ORG_MERGE_RELEASE_REASON_MAX,
	ORG_MERGE_RELEASE_REASON_MIN,
	type OrgMergeRelease,
	type OrgMergeStepErrorCode,
} from "@teacher-os/api/org-merge-contracts";
import {
	ConfirmActionDialog,
	formatFeedbackDateTime,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Field, Textarea } from "@teacher-os/ui/components/web-kit/field";
import { useRef, useState } from "react";
import { DialogAlert } from "@/components/centers/center-ui";
import { DifferenceTable } from "./difference-table";
import { differenceFix } from "./difference-texts";
import { Bullets, CountTable, TechnicalName } from "./merge-details";
import { teacherLabel } from "./merge-phase";
import { referenceLabel } from "./merge-texts";

const STEP_LABELS = { finish: "Hoàn tất", undo: "Hoàn tác" } as const;

/**
 * Lần chạy hỏng gần nhất nói lại ở thì quá khứ. Lời báo lỗi của máy chủ không dùng
 * lại được ở đây: nó tả lúc giáo viên còn bị khóa.
 */
export const FAILURE_TEXTS: Record<OrgMergeStepErrorCode, string> = {
	MERGE_NOT_FOUND: "không tìm thấy lần gộp",
	WRONG_PHASE: "bước đó không dùng được vào lúc đó",
	BLOCKED: "còn việc phải xử lý trước",
	DATA_CHANGED: "dữ liệu đổi trong lúc chạy",
	CHECK_EXPIRED: "kết quả kiểm tra đã quá hạn",
	CHECK_REPLACED: "có người vừa kiểm tra lại",
	ANOTHER_RUN_ACTIVE: "một lần gộp khác đang chạy",
	TOO_EARLY: "chưa hết giờ chờ",
	VERIFICATION_FAILED: "đối chiếu thấy chỗ lệch",
	LATE_ROWS_REFUSED: "còn dòng ghi muộn chưa chuyển theo được",
	OUTCOME_UNKNOWN: "chạy quá lâu hoặc bị ngắt nên không rõ kết quả",
};

/** Chỗ lệch có từ trước khi mở khóa: không phải do giáo viên làm sau đó. */
function EarlierDifferences({
	lastFailure,
	takenBack,
}: Pick<OrgMergeRelease, "lastFailure"> & { takenBack: boolean }) {
	const differences = lastFailure?.differences;
	if (!lastFailure || differences?.length === 0) return null;
	if (!differences) {
		return (
			<p>
				<span className="font-medium">Không rõ có chỗ lệch nào:</span> dữ liệu
				chưa được đối chiếu lần nào từ khi chuyển.
			</p>
		);
	}
	return (
		<div className="flex flex-col gap-2" data-testid="merge-earlier-damage">
			<p>
				<span className="font-medium">Đã lệch từ trước khi mở khóa:</span> các
				chỗ này không do giáo viên làm sau đó và không xác nhận được. Phải sửa
				xong thì Hoàn tất mới qua.
			</p>
			<DifferenceTable
				caption="Chỗ lệch có từ trước khi mở khóa"
				differences={differences}
				fixOf={(check) => differenceFix(check, takenBack)}
			/>
		</div>
	);
}

function RowsLeft({
	rowsLeft,
	compared,
}: Pick<OrgMergeRelease, "rowsLeft"> & {
	/** Đã đối chiếu ít nhất một lần từ khi chuyển, dù không qua. */
	compared: boolean;
}) {
	if (rowsLeft === null) {
		return (
			<p>
				<span className="font-medium">Không đo được</span> số dòng còn nằm sai
				nơi lúc mở khóa. Có thể vẫn còn.
			</p>
		);
	}
	if (rowsLeft.length === 0) {
		return (
			<p>
				Lúc mở khóa không còn dòng nào nằm sai nơi.
				{!compared && " Các phép kiểm khác vẫn chưa chạy."}
			</p>
		);
	}
	return (
		<CountTable
			caption="Dòng còn nằm sai nơi lúc mở khóa"
			headers={["Dữ liệu", "Số dòng"]}
			rows={rowsLeft.map(({ table, rows }) => ({
				key: table,
				name: <TechnicalName label={referenceLabel(table)} raw={table} />,
				counts: [rows],
			}))}
		/>
	);
}

/** Vì sao lần này được mở khóa khi chưa đối chiếu, để người làm tiếp hiểu. */
export function ReleasePanel({
	release,
	takenBack,
}: {
	release: OrgMergeRelease;
	takenBack: boolean;
}) {
	const { releasedAt, releasedBy, reason, lastFailure, rowsLeft } = release;
	return (
		<div
			className="flex flex-col gap-3 rounded-lg border border-warn/50 bg-warn-soft px-4 py-3 text-sm"
			data-testid="merge-release"
		>
			<dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)]">
				<dt className="font-medium">Mở khóa lúc</dt>
				<dd>
					{formatFeedbackDateTime(releasedAt)},{" "}
					{releasedBy ? `bởi ${releasedBy}` : "bởi một tài khoản không còn nữa"}
				</dd>
				<dt className="font-medium">Lý do</dt>
				<dd className="whitespace-pre-wrap break-words">
					{reason ?? "Không rõ, vì không đọc lại được chi tiết đã lưu."}
				</dd>
				<dt className="font-medium">Lần chạy hỏng gần nhất</dt>
				<dd>
					{lastFailure
						? `${STEP_LABELS[lastFailure.step]} lúc ${formatFeedbackDateTime(lastFailure.at)}: ${FAILURE_TEXTS[lastFailure.code]}.`
						: reason === null
							? "Không rõ."
							: "Chưa có lần nào chạy hỏng."}
				</dd>
			</dl>
			<EarlierDifferences lastFailure={lastFailure} takenBack={takenBack} />
			<RowsLeft
				rowsLeft={rowsLeft}
				compared={(lastFailure?.differences ?? null) !== null}
			/>
		</div>
	);
}

/** Đường thoát khi Hoàn tất không qua được: nói rõ là chưa có gì được kiểm. */
export function ReleaseDialog({
	teacherName,
	teacherEmail,
	targetName,
	takenBack,
	outdated,
	reason,
	busy,
	onReasonChange,
	onClose,
	onConfirm,
}: {
	teacherName: string;
	teacherEmail: string | null;
	targetName: string;
	/** Dữ liệu đã trả về nơi cũ, không phải đang ở trung tâm. */
	takenBack: boolean;
	/** Vì sao không còn được bấm; có giá trị thì nút xác nhận biến mất. */
	outdated: string | null;
	reason: string;
	busy: boolean;
	onReasonChange: (reason: string) => void;
	onClose: () => void;
	onConfirm: () => void;
}) {
	const [tried, setTried] = useState(false);
	const field = useRef<HTMLTextAreaElement>(null);
	const { length } = reason.trim();
	const problem =
		length < ORG_MERGE_RELEASE_REASON_MIN
			? `Viết ít nhất ${ORG_MERGE_RELEASE_REASON_MIN} ký tự.`
			: length > ORG_MERGE_RELEASE_REASON_MAX
				? `Dài quá ${ORG_MERGE_RELEASE_REASON_MAX} ký tự, hãy viết ngắn lại.`
				: undefined;
	return (
		<ConfirmActionDialog
			open
			title="Mở khóa khi chưa đối chiếu?"
			description={`Chỉ dùng khi Hoàn tất không qua được mà ${teacherLabel({ teacherName, teacherEmail })} cần làm việc ngay. Hãy thử Hoàn tất trước.`}
			confirmLabel="Mở khóa, chưa đối chiếu"
			confirmVariant="destructive"
			cancelLabel="Đóng"
			busy={busy}
			onCancel={onClose}
			onConfirm={
				outdated
					? undefined
					: () => {
							if (!problem) return onConfirm();
							setTried(true);
							field.current?.focus();
						}
			}
		>
			<Bullets
				items={[
					`${teacherName} lưu lại được ngay.`,
					"Dữ liệu CHƯA được đối chiếu. Vài mục ghi quanh lúc chuyển có thể chưa thấy; báo trước cho giáo viên.",
					takenBack
						? "Bước này không chuyển thêm dữ liệu nào và không đưa dữ liệu trở lại trung tâm."
						: "Bước này không chuyển thêm dữ liệu nào và không hoàn tác lần gộp.",
					`Chưa gộp được lần nào khác cho ${teacherName} hoặc ${targetName} cho tới khi khóa lại và đối chiếu xong.`,
				]}
			/>
			<Field
				label="Lý do"
				help={`${length}/${ORG_MERGE_RELEASE_REASON_MAX} ký tự. Để người làm tiếp hiểu chuyện gì đã xảy ra. Đừng ghi tên, email hay số điện thoại.`}
				error={tried ? problem : undefined}
				required
			>
				<Textarea
					ref={field}
					value={reason}
					disabled={busy}
					onChange={(event) => onReasonChange(event.target.value)}
				/>
			</Field>
			{outdated && <DialogAlert>{outdated}</DialogAlert>}
		</ConfirmActionDialog>
	);
}

export function ResumeDialog({
	teacherName,
	teacherEmail,
	outdated,
	busy,
	onClose,
	onConfirm,
}: {
	teacherName: string;
	teacherEmail: string | null;
	/** Như ở `ReleaseDialog`. */
	outdated: string | null;
	busy: boolean;
	onClose: () => void;
	onConfirm: () => void;
}) {
	return (
		<ConfirmActionDialog
			open
			title="Khóa lại để đối chiếu?"
			description={`Hãy hẹn giờ với ${teacherLabel({ teacherName, teacherEmail })} trước khi bấm.`}
			confirmLabel="Khóa lại"
			cancelLabel="Đóng"
			busy={busy}
			onCancel={onClose}
			onConfirm={outdated ? undefined : onConfirm}
		>
			<Bullets
				items={[
					`${teacherName} lại chỉ xem được, không lưu được gì, cho tới khi bạn bấm Hoàn tất.`,
					"Giờ chờ chạy lại từ đầu, ít nhất khoảng 6 phút.",
					"Những gì giáo viên đã xóa hay sửa từ lúc mở khóa có thể hiện thành chỗ lệch. Hỏi lại giáo viên rồi mới xác nhận.",
				]}
			/>
			{outdated && <DialogAlert>{outdated}</DialogAlert>}
		</ConfirmActionDialog>
	);
}
