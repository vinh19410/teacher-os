import { classTypeUsesBand } from "@teacher-os/api/contracts";
import { useState } from "react";

import { ImportSyllabusModal } from "@/components/modals/import-syllabus-modal";
import { SyncCurriculumModal } from "@/components/modals/sync-curriculum-modal";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CLASS_TYPE_LABELS, type ClassGroup } from "@/lib/mock-data";
import {
	useClassCurriculum,
	useClassCurriculumSyncState,
} from "@/lib/repos/use-syllabus";
import type { DirectKernelAction } from "@/lib/use-direct-kernel-action";

export interface CurriculumManagementSectionProps {
	cls: ClassGroup;
	hasRealSessions?: boolean;
	run: DirectKernelAction["run"];
	isPending: DirectKernelAction["isPending"];
	busy: boolean;
}

/**
 * Issue #221: the curriculum card is assignment-only — it attaches or
 * removes the class's template copy. Progress lives in the page header
 * StatCards and the schedule table; content editing moved to the
 * "Quản lý buổi" modal (phase 2).
 *
 * Issue #394: giáo trình đọc qua `useClassCurriculum` (nguồn sự thật
 * `syllabus.class_id`). Chỉ còn hai trạng thái: có giáo trình / chưa có —
 * nhánh "con trỏ lệch" đã xoá vì server không còn rẽ theo con trỏ.
 * Markup theo design v2 (#391): thẻ trắng viền, empty state viền đứt.
 */
export function CurriculumManagementSection({
	cls,
	hasRealSessions,
	run,
	isPending,
	busy,
}: CurriculumManagementSectionProps) {
	const sy = useClassCurriculum(cls.id);
	const syncState = useClassCurriculumSyncState(cls.id);
	const [importOpen, setImportOpen] = useState(false);
	const [syncOpen, setSyncOpen] = useState(false);
	const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

	return (
		<div>
			{sy ? (
				<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
					<div className="min-w-0 flex-1">
						<div className="font-semibold text-sm">{sy.name}</div>
						<div className="text-muted-foreground text-xs">
							{[
								classTypeUsesBand(cls.type) && classTypeUsesBand(sy.type)
									? sy.level.trim()
									: "",
								sy.skills.length > 0
									? sy.skills.join(", ")
									: CLASS_TYPE_LABELS[sy.type],
								`${sy.totalLessons} buổi`,
							]
								.filter(Boolean)
								.join(" · ")}
						</div>
						{syncState.kind !== "no-curriculum" ? (
							<div className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
								{syncState.kind === "synced" ? (
									<>
										<span
											aria-hidden="true"
											className="size-2 shrink-0 rounded-full bg-[var(--success)]"
										/>
										<span>Đã đồng bộ với template gốc</span>
									</>
								) : syncState.kind === "out-of-sync" ? (
									<>
										<span
											aria-hidden="true"
											className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
										/>
										<span>Có thay đổi so với template gốc</span>
									</>
								) : (
									<>
										<span
											aria-hidden="true"
											className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
										/>
										<span>Template gốc đã bị xóa</span>
									</>
								)}
							</div>
						) : null}
					</div>
					<div className="flex flex-wrap items-center gap-2 sm:shrink-0">
						{syncState.kind === "missing-source-template" ? (
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() => setSyncOpen(true)}
							>
								Đồng bộ từ template khác
							</Button>
						) : (
							<Button
								variant="outline"
								size="sm"
								disabled={busy || syncState.kind === "synced"}
								onClick={() => setSyncOpen(true)}
							>
								Đồng bộ lại
							</Button>
						)}
						<Button
							variant="secondary"
							size="sm"
							disabled={busy}
							onClick={() => setConfirmRemoveOpen(true)}
						>
							Gỡ giáo trình
						</Button>
					</div>
				</div>
			) : (
				<div className="rounded-lg border border-dashed p-6 text-center">
					<p className="text-muted-foreground text-sm">
						Lớp chưa có giáo trình. Nhập một bản sao từ template — chỉnh sửa
						trên lớp không ảnh hưởng template hay lớp khác.
					</p>
					<Button
						size="sm"
						className="mt-4"
						onClick={() => setImportOpen(true)}
					>
						Nhập từ template
					</Button>
				</div>
			)}

			<ImportSyllabusModal
				key={`import-${cls.id}`}
				open={importOpen}
				onClose={() => setImportOpen(false)}
				classId={cls.id}
			/>
			<SyncCurriculumModal
				key={`sync-${cls.id}`}
				open={syncOpen}
				onClose={() => setSyncOpen(false)}
				classId={cls.id}
				hasRealSessions={hasRealSessions}
			/>
			<Modal
				open={confirmRemoveOpen}
				onClose={busy ? () => undefined : () => setConfirmRemoveOpen(false)}
				title="Gỡ giáo trình khỏi lớp?"
			>
				<p className="text-muted-foreground text-sm">
					Toàn bộ cây giáo trình của lớp (kèm tiến độ buổi học) sẽ bị xoá.
					Template gốc và các lớp khác không bị ảnh hưởng. Hành động này không
					thể hoàn tác.
				</p>
				<div className="mt-4 flex justify-end gap-2 border-border border-t border-solid pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={() => setConfirmRemoveOpen(false)}
						disabled={busy || isPending("remove-curriculum")}
					>
						Để lại
					</Button>
					<Button
						variant="danger"
						size="sm"
						disabled={busy || isPending("remove-curriculum")}
						onClick={() => {
							setConfirmRemoveOpen(false);
							void run(
								"remove-curriculum",
								{ type: "remove-curriculum", classId: cls.id },
								"Đã gỡ giáo trình.",
							);
						}}
					>
						{isPending("remove-curriculum") ? "Đang gỡ…" : "Gỡ giáo trình"}
					</Button>
				</div>
			</Modal>
		</div>
	);
}
