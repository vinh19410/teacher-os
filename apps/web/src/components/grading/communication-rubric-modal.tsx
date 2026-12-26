import { communicationRubricForSkill } from "@teacher-os/api/lib/communication-rubric";
import {
	criteriaForSkill,
	criterionLabelForScale,
	type GradableSkill,
} from "@teacher-os/api/lib/ielts-band";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/** Modal hiển thị toàn bảng Rubric FOU&FT thang 100 cho Speaking hoặc Writing. */
export function CommunicationRubricModal({
	open,
	skill,
	onClose,
}: {
	open: boolean;
	skill: GradableSkill;
	onClose: () => void;
}) {
	if (!open) return null;
	const keys = criteriaForSkill(skill);
	const rows = communicationRubricForSkill(skill);

	return (
		<Modal
			open={open}
			onClose={onClose}
			size="xl"
			scrollableBody
			title={
				skill === "speaking"
					? "Bảng Rubric Speaking — Giao tiếp (thang 100)"
					: "Bảng Rubric Writing — Giao tiếp (thang 100)"
			}
			description="Tham chiếu tiêu chí chấm FOU&FT theo thang điểm 0–100."
			footer={
				<Button
					type="button"
					variant="outline"
					data-testid="close-rubric-modal"
					onClick={onClose}
				>
					Đóng
				</Button>
			}
		>
			<div
				data-testid="communication-rubric-table"
				className="overflow-x-auto rounded-lg border border-border"
			>
				<table className="w-full min-w-[680px] border-collapse text-left text-xs">
					<thead>
						<tr className="border-border border-b bg-muted/60">
							<th className="w-28 px-3 py-2.5 font-semibold text-foreground">
								Điểm
							</th>
							{keys.map((key) => (
								<th
									key={key}
									className="px-3 py-2.5 font-semibold text-foreground"
								>
									{criterionLabelForScale(skill, key, "", "communication_100")}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="divide-y divide-border">
						{rows.map((row) => (
							<tr key={row.levelKey} className="align-top">
								<td className="whitespace-nowrap px-3 py-2.5 font-semibold text-foreground tabular-nums">
									{row.scoreLabel}
								</td>
								{keys.map((key) => (
									<td
										key={key}
										className="px-3 py-2.5 text-muted-foreground leading-relaxed"
									>
										{row.descriptors[key] ?? "—"}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</Modal>
	);
}
