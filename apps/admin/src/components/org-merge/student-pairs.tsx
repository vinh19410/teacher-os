import type { OrgMergeStudentPairCandidate } from "@teacher-os/api/org-merge-contracts";
import { useId } from "react";
import { StatusChip } from "@/components/centers/center-ui";
import { checkboxClass, formatCount } from "./merge-details";

export const pairKey = (pair: OrgMergeStudentPairCandidate): string =>
	JSON.stringify([pair.sourceStudentId, pair.targetStudentId]);

const nameKey = (name: string): string =>
	name.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("vi");

/**
 * Hai hồ sơ mang tên khác nhau. Dấu cũng tính: "Minh Anh" và "Minh Ánh" có thể là
 * hai chị em dùng chung email của phụ huynh.
 */
const namesDiffer = (pair: OrgMergeStudentPairCandidate): boolean =>
	nameKey(pair.sourceName) !== nameKey(pair.targetName);

function Profile({
	place,
	name,
	email,
}: {
	place: string;
	name: string;
	email: string;
}) {
	return (
		<span className="min-w-0">
			<span className="block text-muted-foreground text-xs">{place}</span>
			<span className="block break-words font-medium">{name}</span>
			<span className="block break-all text-muted-foreground text-xs">
				{email || "Chưa có email"}
			</span>
		</span>
	);
}

function PairRow({
	pair,
	approved,
	disabled,
	onToggle,
}: {
	pair: OrgMergeStudentPairCandidate;
	approved: boolean;
	disabled: boolean;
	onToggle: () => void;
}) {
	const noteId = useId();
	const differs = namesDiffer(pair);
	return (
		<li className="px-3 py-3 text-sm">
			<label className="flex cursor-pointer items-start gap-3">
				<input
					type="checkbox"
					className={checkboxClass}
					checked={approved}
					disabled={disabled}
					aria-describedby={differs ? noteId : undefined}
					onChange={onToggle}
				/>
				<span className="grid min-w-0 flex-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
					<span className="sm:max-lg:col-span-2 lg:order-last">
						<StatusChip
							tone={differs ? "danger" : pair.required ? "warn" : "muted"}
						>
							{differs
								? "Khác tên"
								: pair.required
									? "Trùng email"
									: "Trùng tên và số điện thoại"}
						</StatusChip>
					</span>
					<Profile
						place="Hồ sơ của giáo viên"
						name={pair.sourceName}
						email={pair.sourceEmail}
					/>
					<Profile
						place="Hồ sơ ở trung tâm, được giữ lại"
						name={pair.targetName}
						email={pair.targetEmail}
					/>
				</span>
			</label>
			{differs && (
				<p
					id={noteId}
					className="mt-3 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2"
				>
					Hai hồ sơ này trùng email nhưng khác tên. Ghép thì lớp, bài làm và
					công nợ của {pair.sourceName || "người thứ nhất"} nằm dưới tên{" "}
					{pair.targetName || "người thứ hai"}.{" "}
					<strong className="font-medium">
						Nếu là hai người khác nhau, chẳng hạn anh chị em dùng chung email
						của phụ huynh, thì đừng duyệt:
					</strong>{" "}
					sửa email của một hồ sơ rồi xem trước lại.
				</p>
			)}
		</li>
	);
}

/** Các hồ sơ trùng nhau ở hai nơi; người duyệt so từng cặp rồi quyết định. */
export function PairPicker({
	pairs,
	approved,
	disabled,
	unknownBefore,
	onToggle,
}: {
	pairs: OrgMergeStudentPairCandidate[];
	approved: ReadonlySet<string>;
	disabled: boolean;
	/** Mở lại một lần xem trước mà trang này không biết đã duyệt những cặp nào. */
	unknownBefore: boolean;
	onToggle: (pair: OrgMergeStudentPairCandidate) => void;
}) {
	return (
		<section className="flex flex-col gap-3" data-testid="merge-pairs">
			<div>
				<h3 className="font-semibold text-sm">Học viên trùng</h3>
				<p className="mt-1 text-sm">
					Mỗi cặp dưới đây là một hồ sơ của giáo viên trùng email, hoặc trùng cả
					tên và số điện thoại, với một hồ sơ ở trung tâm. Trùng chưa chắc là
					cùng một người: hãy so tên của từng cặp. Đánh dấu là ghép: hồ sơ ở
					trung tâm được giữ, còn lớp và bài làm của hồ sơ kia chuyển sang đó.
				</p>
				<p className="mt-1 text-sm">
					Cặp trùng email phải được ghép, hoặc sửa email của một hồ sơ, thì mới
					gộp được. Cặp còn lại mà không ghép thì trung tâm có hai hồ sơ.
				</p>
			</div>
			{unknownBefore && (
				<p
					role="status"
					className="rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-sm"
				>
					Lần xem trước cũ có thể đã duyệt một số cặp, nhưng trang này không còn
					giữ danh sách đó. Hãy so và duyệt lại các cặp cần ghép.
				</p>
			)}
			<ul className="flex flex-col divide-y rounded-lg border">
				{pairs.map((pair) => {
					const key = pairKey(pair);
					return (
						<PairRow
							key={key}
							pair={pair}
							approved={approved.has(key)}
							disabled={disabled}
							onToggle={() => onToggle(pair)}
						/>
					);
				})}
			</ul>
		</section>
	);
}

/** Ai sẽ được ghép với ai, đọc lại lần cuối trước khi gộp. */
export function ApprovedPairs({
	pairs,
	leftApart,
}: {
	pairs: readonly OrgMergeStudentPairCandidate[];
	/** Số cặp trùng không được ghép. */
	leftApart: number;
}) {
	const titleId = useId();
	if (pairs.length + leftApart === 0) return null;
	// Danh sách dài phải cuộn, nên cặp dễ nhầm người đứng đầu và được đếm ở tiêu đề.
	const differing = pairs.filter(namesDiffer);
	const listed = [...differing, ...pairs.filter((pair) => !namesDiffer(pair))];
	return (
		<section className="flex flex-col gap-2 text-sm" aria-labelledby={titleId}>
			<h3 id={titleId} className="font-semibold">
				{pairs.length === 0
					? "Không ghép học viên nào"
					: differing.length > 0
						? `Ghép ${formatCount(pairs.length)} học viên, trong đó ${formatCount(differing.length)} cặp khác tên`
						: `Ghép ${formatCount(pairs.length)} học viên có hồ sơ ở cả hai nơi`}
			</h3>
			{pairs.length > 0 && (
				<ul
					className="max-h-56 shrink-0 divide-y overflow-y-auto rounded-lg border"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: vùng cuộn phải tới được bằng bàn phím.
					tabIndex={0}
				>
					{listed.map((pair) => (
						<li key={pairKey(pair)} className="break-words px-3 py-2">
							{pair.sourceName} <span aria-hidden="true">→</span>
							<span className="sr-only">ghép vào</span> {pair.targetName}
							{namesDiffer(pair) && (
								<strong className="font-medium text-destructive">
									{" "}
									· Khác tên
								</strong>
							)}
						</li>
					))}
				</ul>
			)}
			{leftApart > 0 && (
				<p>
					{formatCount(leftApart)} cặp trùng tên và số điện thoại không ghép:
					trung tâm sẽ có hai hồ sơ cho mỗi cặp.
				</p>
			)}
		</section>
	);
}
