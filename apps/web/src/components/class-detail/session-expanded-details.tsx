import { useQuery } from "@tanstack/react-query";
import type { SyllabusBankMaterialRef } from "@teacher-os/api/material-contracts";
import { Badge } from "@/components/ui/badge";
import {
	fetchSessionMaterials,
	materialErrorMessage,
	sessionMaterialsQueryKey,
} from "@/lib/repos/materials";
import {
	formatMaterialSliceBadge,
	normalizeSyllabusMaterialNote,
	partitionSessionMaterials,
} from "@/lib/session-materials-display";

export interface SessionExpandedDetailsProps {
	classId: string;
	dateISO: string;
	fetchLiveMaterials: boolean;
	projectedCurriculumMaterials?: readonly SyllabusBankMaterialRef[];
	syllabusMaterialsNote: string | null;
	objectives: string | null;
	hasCurriculumLesson: boolean;
}

/**
 * Chi tiết mở rộng của một buổi học trong `ClassSessionsSection`: hiển thị
 * đồng bộ nguồn tài liệu thật của buổi (`lesson_material` + `curriculumMaterials`
 * qua `sessionMaterialsQueryKey`) khớp với `SessionMaterialsModal`, và tách
 * riêng ghi chú text giáo trình nếu có.
 */
export function SessionExpandedDetails({
	classId,
	dateISO,
	fetchLiveMaterials,
	projectedCurriculumMaterials,
	syllabusMaterialsNote,
	objectives,
	hasCurriculumLesson,
}: SessionExpandedDetailsProps) {
	const sessionQuery = useQuery({
		queryKey: sessionMaterialsQueryKey(classId, dateISO),
		queryFn: ({ signal }) => fetchSessionMaterials(classId, dateISO, signal),
		enabled: fetchLiveMaterials,
	});

	const partitioned = fetchLiveMaterials
		? partitionSessionMaterials(sessionQuery.data)
		: {
				lectureItems: [],
				curriculumItems: projectedCurriculumMaterials ?? [],
				homeworkItems: [],
				totalCount: projectedCurriculumMaterials?.length ?? 0,
			};

	const syllabusNote = normalizeSyllabusMaterialNote(syllabusMaterialsNote);
	const showObjectives = hasCurriculumLesson || Boolean(objectives);

	return (
		<div
			data-testid="session-expanded-details"
			className="w-full min-w-0 space-y-1.5 border-border border-t pt-2 text-muted-foreground text-xs"
		>
			<div className="min-w-0 pl-0 sm:pl-9">
				<span className="font-medium text-foreground">Tài liệu: </span>
				{fetchLiveMaterials && sessionQuery.isPending ? (
					<span>Đang tải tài liệu…</span>
				) : fetchLiveMaterials && sessionQuery.isError ? (
					<span
						role="alert"
						className="inline-flex flex-wrap items-center gap-1.5 text-destructive"
					>
						<span>{materialErrorMessage(sessionQuery.error)}</span>
						<button
							type="button"
							disabled={sessionQuery.isFetching}
							aria-busy={sessionQuery.isFetching}
							onClick={() => void sessionQuery.refetch()}
							className="font-medium text-foreground underline underline-offset-4 hover:text-primary focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
						>
							{sessionQuery.isFetching ? "Đang tải lại…" : "Thử lại"}
						</button>
					</span>
				) : partitioned.totalCount === 0 ? (
					<span>Chưa có tài liệu</span>
				) : (
					<ul
						aria-label="Tài liệu buổi học"
						className="mt-1 grid min-w-0 gap-1"
					>
						{partitioned.lectureItems.map((item) => {
							const sliceBadge = formatMaterialSliceBadge(item);
							return (
								<li
									key={`lecture-${item.id}`}
									className="flex min-w-0 flex-wrap items-center gap-1.5"
								>
									<span className="min-w-0 break-words text-foreground">
										{item.title}
									</span>
									{sliceBadge && (
										<Badge
											variant="secondary"
											title={sliceBadge}
											className="max-w-full truncate text-[10px] tabular-nums"
										>
											{sliceBadge}
										</Badge>
									)}
								</li>
							);
						})}
						{partitioned.curriculumItems.map((item) => (
							<li
								key={`curriculum-${item.id}`}
								className="flex min-w-0 flex-wrap items-center gap-1.5"
							>
								<span className="min-w-0 break-words text-foreground">
									{item.title}
								</span>
								<Badge variant="secondary" className="text-[10px]">
									Từ giáo trình
								</Badge>
							</li>
						))}
						{partitioned.homeworkItems.map((item) => {
							const sliceBadge = formatMaterialSliceBadge(item);
							return (
								<li
									key={`homework-${item.id}`}
									className="flex min-w-0 flex-wrap items-center gap-1.5"
								>
									<span className="min-w-0 break-words text-foreground">
										{item.title}
									</span>
									<Badge variant="outline" className="text-[10px]">
										Tài liệu mở rộng
									</Badge>
									{sliceBadge && (
										<Badge
											variant="secondary"
											title={sliceBadge}
											className="max-w-full truncate text-[10px] tabular-nums"
										>
											{sliceBadge}
										</Badge>
									)}
								</li>
							);
						})}
					</ul>
				)}
			</div>
			{syllabusNote && (
				<div className="min-w-0 break-words pl-0 sm:pl-9">
					<span className="font-medium text-foreground">
						Ghi chú giáo trình:{" "}
					</span>
					<span>{syllabusNote}</span>
				</div>
			)}
			{showObjectives && (
				<div className="min-w-0 break-words pl-0 sm:pl-9">
					<span className="font-medium text-foreground">Mục tiêu: </span>
					<span>{objectives || "Chưa có mục tiêu"}</span>
				</div>
			)}
		</div>
	);
}
