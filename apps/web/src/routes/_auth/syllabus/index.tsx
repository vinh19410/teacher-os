import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { classTypeUsesBand } from "@teacher-os/api/contracts";
import { CopyPlus } from "lucide-react";
import { useState } from "react";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { AddSyllabusModal } from "@/components/modals/add-syllabus-modal";
import { DuplicateSyllabusModal } from "@/components/modals/duplicate-syllabus-modal";
import { DeleteSyllabusButton } from "@/components/syllabus/delete-syllabus-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { PageHead } from "@/components/ui/page-head";
import { Tag } from "@/components/ui/tag";
import { useIsClassScoped } from "@/lib/class-scope";
import {
	contentOwnershipLabel,
	contentReadOnlyReason,
	isLockedOwnContent,
	useCanEditContent,
} from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import { CLASS_TYPE_LABELS, type SyllabusTemplate } from "@/lib/mock-data";
import { PORTAL } from "@/lib/portal";
import { useTemplates } from "@/lib/repos/use-syllabus";

export const Route = createFileRoute("/_auth/syllabus/")({
	component: SyllabusRoute,
});

const FILTERS = ["Tất cả", "Viết", "Nói", "Đọc", "Nghe"];
const SKILL_MAP: Record<string, string> = {
	Viết: "Writing",
	Nói: "Speaking",
	Đọc: "Reading",
	Nghe: "Listening",
};

function SyllabusRoute() {
	const navigate = useNavigate();
	const templates = useTemplates();
	const { classesForSyllabus, refresh } = useData();
	const canEditContent = useCanEditContent();
	// Giáo viên đứng lớp không tạo giáo trình mới; họ nhân bản rồi sửa bản của mình.
	const canCreate = !useIsClassScoped();
	const [filter, setFilter] = useState("Tất cả");
	const [modalOpen, setModalOpen] = useState(false);
	const [duplicateSource, setDuplicateSource] =
		useState<SyllabusTemplate | null>(null);

	const list =
		filter === "Tất cả"
			? templates
			: templates.filter((s) => {
					const wireSkill = SKILL_MAP[filter] ?? filter;
					return s.skills.includes(wireSkill);
				});

	// Chủ trung tâm đọc tên gọi tiếng Việt; khu giáo viên giữ từ đang dùng.
	const isCenter = PORTAL === "center";
	const createLabel = isCenter ? "+ Tạo giáo trình" : "+ Tạo syllabus";

	return (
		<div>
			<PageHead
				kicker={`${templates.length} ${isCenter ? "giáo trình" : "template"} · ${templates.reduce((sum, s) => sum + s.totalLessons, 0)} buổi tổng cộng`}
				title="Giáo trình"
				action={
					canCreate ? (
						<Button onClick={() => setModalOpen(true)}>{createLabel}</Button>
					) : undefined
				}
			/>
			<div className="mb-4">
				<ChipFilter options={FILTERS} value={filter} onChange={setFilter} />
			</div>
			{templates.length === 0 ? (
				<Card
					variant="white"
					className="p-8 text-center"
					data-testid="syllabus-empty-state"
				>
					<h2 className="font-semibold text-lg">
						{isCenter ? "Chưa có giáo trình nào" : "Chưa có syllabus nào"}
					</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						{canCreate
							? `Bấm "${createLabel}" ở góc trên để tạo giáo trình mẫu hoặc nhập từ file Excel (.xlsx).`
							: "Giáo trình mẫu trong kho chung của trung tâm sẽ hiện ở đây để bạn xem và nhân bản."}
					</p>
				</Card>
			) : list.length === 0 ? (
				<Card variant="white" className="p-8 text-center">
					<p className="text-muted-foreground text-xs">
						Không có giáo trình nào phù hợp với bộ lọc.
					</p>
				</Card>
			) : (
				<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
					{list.map((sy) => {
						const inUse = classesForSyllabus(sy.id).length;
						const ownershipLabel = contentOwnershipLabel(sy.ownership);
						return (
							<Card
								key={sy.id}
								variant="white"
								role="button"
								tabIndex={0}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										navigate({
											to: "/syllabus/$syllabusId",
											params: { syllabusId: sy.id },
										});
									}
								}}
								className="cursor-pointer transition-shadow duration-[150ms] hover:shadow-[var(--elev-raised)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
								onClick={() =>
									navigate({
										to: "/syllabus/$syllabusId",
										params: { syllabusId: sy.id },
									})
								}
							>
								<div className="flex items-start justify-between gap-3">
									<div className="flex min-w-0 flex-wrap gap-1">
										{sy.skills.length > 0 ? (
											sy.skills.map((sk) => <Tag key={sk}>{sk}</Tag>)
										) : (
											<Tag>{CLASS_TYPE_LABELS[sy.type]}</Tag>
										)}
										{classTypeUsesBand(sy.type) && sy.level.trim() !== "" && (
											<Tag>{sy.level}</Tag>
										)}
									</div>
									<span className="shrink-0 text-muted-foreground text-xs">
										{sy.totalLessons} buổi
									</span>
								</div>
								<h3 className="mt-3 break-words font-semibold text-lg">
									{sy.name}
								</h3>
								<p className="mt-2 text-muted-foreground text-sm leading-[1.45]">
									{sy.description}
								</p>
								{ownershipLabel && (
									<p className="mt-2 text-muted-foreground text-sm">
										{ownershipLabel}
									</p>
								)}
								{isLockedOwnContent(sy) && (
									<p className="mt-1 text-muted-foreground text-sm">
										{contentReadOnlyReason(sy.ownership)}
									</p>
								)}
								<div className="mt-4">
									<div className="mb-1 flex justify-between">
										<span className="text-muted-foreground text-xs">
											Module
										</span>
										<span className="text-muted-foreground text-xs">
											{sy.modules.length}
										</span>
									</div>
								</div>
								<div className="mt-4 flex flex-wrap items-center justify-between gap-2">
									<Badge variant={inUse > 0 ? "accent" : "muted"}>
										Đang dùng {inUse} lớp
									</Badge>
									<div className="flex flex-wrap items-center gap-2">
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid={`duplicate-syllabus-btn-${sy.id}`}
											aria-label={`Nhân bản giáo trình ${sy.name}`}
											onClick={(e) => {
												e.stopPropagation();
												setDuplicateSource(sy);
											}}
											onKeyDown={(e) => {
												if (e.key === "Enter" || e.key === " ") {
													e.stopPropagation();
												}
											}}
										>
											<CopyPlus aria-hidden="true" className="size-3.5" />
											Nhân bản
										</Button>
										<ShareSyllabusAction syllabus={sy} onShared={refresh} />
										{canEditContent(sy) && (
											<DeleteSyllabusButton
												syllabusId={sy.id}
												name={sy.name}
												inUse={inUse}
											/>
										)}
									</div>
								</div>
							</Card>
						);
					})}
				</div>
			)}
			<AddSyllabusModal
				open={modalOpen}
				onClose={() => setModalOpen(false)}
				onCreated={(id) =>
					navigate({ to: "/syllabus/$syllabusId", params: { syllabusId: id } })
				}
			/>
			<DuplicateSyllabusModal
				open={duplicateSource !== null}
				source={duplicateSource}
				inUse={
					duplicateSource ? classesForSyllabus(duplicateSource.id).length : 0
				}
				onClose={() => setDuplicateSource(null)}
				onDuplicated={(newId) =>
					navigate({
						to: "/syllabus/$syllabusId",
						params: { syllabusId: newId },
					})
				}
			/>
		</div>
	);
}

/** Cả thẻ là một nút mở giáo trình, nên thao tác bên trong không được lan ra thẻ. */
function ShareSyllabusAction({
	syllabus,
	onShared,
}: {
	syllabus: SyllabusTemplate;
	onShared: () => Promise<unknown>;
}) {
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: wrapper chỉ stopPropagation, điều hướng do Card đóng vai trò.
		<div
			className="empty:hidden"
			onClick={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === " " || e.key === "Enter") e.stopPropagation();
			}}
		>
			<ShareToBankButton
				kind="syllabus"
				item={{
					id: syllabus.id,
					title: syllabus.name,
					ownership: syllabus.ownership,
				}}
				compact
				onShared={onShared}
			/>
		</div>
	);
}
