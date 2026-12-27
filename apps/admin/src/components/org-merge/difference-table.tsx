import type { OrgMergeDifference } from "@teacher-os/api/org-merge-contracts";
import { differenceText, refusedBeforeNote } from "./difference-texts";
import { CountTable, TechnicalName } from "./merge-details";

/** Các chỗ lệch không xác nhận được, kèm cách gỡ khi nguyên nhân đã rõ. */
export function DifferenceTable({
	caption,
	differences,
	fixOf,
}: {
	caption: string;
	differences: readonly (Pick<OrgMergeDifference, "check" | "rows"> &
		Partial<OrgMergeDifference>)[];
	fixOf: (check: string) => string | null;
}) {
	return (
		<CountTable
			caption={caption}
			headers={["Chỗ lệch", "Lệch"]}
			rows={differences.map((difference) => {
				const { what, value } = differenceText(difference);
				const { refusedBefore } = difference;
				const fix = fixOf(difference.check);
				return {
					key: difference.check,
					name: (
						<>
							<TechnicalName label={what} raw={difference.check} />
							{refusedBefore !== undefined && (
								<p className="mt-1">
									{refusedBeforeNote(difference, refusedBefore)}
								</p>
							)}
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
