import { Link, useNavigate } from "@tanstack/react-router";
import { isClassScopedRole } from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Check, Link2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { useData } from "@/lib/data-store";
import { PORTAL } from "@/lib/portal";
import { normalizeSafeVocabGroupId } from "@/lib/student-portal-url";
import { useVocabCopyLink } from "./use-vocab-copy-link";
import { VocabAssignGroupToClassModal } from "./vocab-assign-group-modal";
import {
	centerIndependentLabel,
	hasClassId,
	resolveTeacherVocabSourceScope,
} from "./vocab-deck-folders";
import { VocabDeckList } from "./vocab-deck-list";
import {
	VocabGroupManagerModal,
	type VocabGroupManagerModalProps,
} from "./vocab-group-manager-modal";

export interface VocabGroupDetailSearch {
	classId?: string;
	source?: string;
}

function parseSafeParam(raw: unknown): string | undefined {
	return normalizeSafeVocabGroupId(raw) ?? undefined;
}

function parseSafeSourceParam(raw: unknown): string | undefined {
	const safe = normalizeSafeVocabGroupId(raw);
	if (!safe || safe === "all") {
		return undefined;
	}
	if (safe === "independent" || safe === "all-classes") {
		return safe;
	}
	if (safe.startsWith("class:")) {
		const classId = parseSafeParam(safe.slice("class:".length));
		return classId ? `class:${classId}` : undefined;
	}
	return undefined;
}

/** Chuẩn hoá query params cho trang chi tiết nhóm bộ từ vựng giáo viên. */
export function validateVocabGroupDetailSearch(
	input: Record<string, unknown> = {},
): VocabGroupDetailSearch {
	const classId = parseSafeParam(input.classId);
	const source = classId ? undefined : parseSafeSourceParam(input.source);
	return {
		...(classId ? { classId } : {}),
		...(source ? { source } : {}),
	};
}

export interface VocabGroupDetailProps {
	groupId: string;
	search: VocabGroupDetailSearch;
	onUpdateSearch?: (patch: Partial<VocabGroupDetailSearch>) => void;
}

export function VocabGroupDetail({
	groupId,
	search,
	onUpdateSearch,
}: VocabGroupDetailProps) {
	const { data } = useData();
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	const usesBankName = isClassScoped || PORTAL === "center";
	const navigate = useNavigate();
	const copyController = useVocabCopyLink();

	const [groupManagerOpen, setGroupManagerOpen] = useState(false);
	const [groupManagerInitialAction, setGroupManagerInitialAction] =
		useState<VocabGroupManagerModalProps["initialAction"]>(null);
	const [assignModalOpen, setAssignModalOpen] = useState(false);
	const [deletingRedirect, setDeletingRedirect] = useState(false);
	const [localSource, setLocalSource] = useState<string | undefined>(
		search.source,
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset modal, local filter & redirect state when navigating across groups
	useEffect(() => {
		setGroupManagerOpen(false);
		setGroupManagerInitialAction(null);
		setAssignModalOpen(false);
		setDeletingRedirect(false);
		setLocalSource(search.source);
	}, [groupId]);

	const activeSourceInput = onUpdateSearch ? search.source : localSource;

	const group = useMemo(
		() => data.vocabGroups.find((g) => g.id === groupId) ?? null,
		[data.vocabGroups, groupId],
	);

	const hasAnyDeckInGroup = useMemo(
		() => data.vocabDecks.some((d) => d.groupId === groupId),
		[data.vocabDecks, groupId],
	);

	const scopedClass = useMemo(
		() =>
			search.classId
				? (data.classes.find((c) => c.id === search.classId) ?? null)
				: null,
		[data.classes, search.classId],
	);
	const hasStaleClassParam = Boolean(search.classId && !scopedClass);

	const groupScopedBaseDecks = useMemo(
		() =>
			data.vocabDecks.filter((deck) => {
				if (deck.groupId !== groupId) return false;
				if (scopedClass && deck.classId !== scopedClass.id) return false;
				return true;
			}),
		[data.vocabDecks, groupId, scopedClass],
	);

	const sourceScope = useMemo(
		() =>
			resolveTeacherVocabSourceScope({
				scopedDecks: groupScopedBaseDecks,
				classes: data.classes,
				isHubMode: !scopedClass,
				sourceFilter: activeSourceInput ?? "all",
				defaultSourceFilter: "all",
				independentLabel: usesBankName
					? centerIndependentLabel(groupScopedBaseDecks)
					: undefined,
			}),
		[
			activeSourceInput,
			data.classes,
			groupScopedBaseDecks,
			usesBankName,
			scopedClass,
		],
	);

	const scopedGroupDecks = sourceScope.decks;
	const totalWords = useMemo(
		() => scopedGroupDecks.reduce((sum, d) => sum + d.wordCount, 0),
		[scopedGroupDecks],
	);
	const canCopyGroupLink = scopedGroupDecks.some(hasClassId);
	const isGroupCopied =
		copyController.copiedTarget?.kind === "group" &&
		copyController.copiedTarget.id === groupId;

	const {
		copiedTarget: activeCopiedTarget,
		clearCopyFeedback,
		clearIfMatches,
	} = copyController;

	useEffect(() => {
		if (
			activeCopiedTarget?.kind === "group" &&
			activeCopiedTarget.id === groupId &&
			!canCopyGroupLink
		) {
			clearCopyFeedback();
		}
	}, [activeCopiedTarget, canCopyGroupLink, clearCopyFeedback, groupId]);

	const backTarget = scopedClass
		? {
				to: "/classes/$classId" as const,
				params: { classId: scopedClass.id },
				search: { tab: "vocab" as const },
				label: `Lớp ${scopedClass.name}`,
			}
		: {
				to: "/vocab" as const,
				params: undefined,
				search: undefined,
				label: "Danh sách bộ từ",
			};

	if (deletingRedirect) {
		return (
			<Card
				data-testid="vocab-group-detail-redirecting"
				className="mx-auto mt-10 max-w-md p-6 text-center"
			>
				<p className="text-muted-foreground text-sm">
					Đang quay lại danh sách bộ từ...
				</p>
			</Card>
		);
	}

	if (!group) {
		return (
			<Card
				data-testid="vocab-group-detail-not-found"
				className="mx-auto mt-10 max-w-md p-6 text-center"
			>
				<h1 className="font-semibold text-xl">Không tìm thấy nhóm từ vựng</h1>
				<p className="mt-2 text-muted-foreground text-sm">
					Nhóm từ vựng này không tồn tại hoặc đã bị xoá.
				</p>
				{scopedClass ? (
					<Link
						to="/classes/$classId"
						params={{ classId: scopedClass.id }}
						search={{ tab: "vocab" }}
						data-testid="vocab-group-detail-back"
						className={backButtonVariants({ className: "mt-4" })}
					>
						<BackButtonIcon />
						{backTarget.label}
					</Link>
				) : (
					<Link
						to="/vocab"
						data-testid="vocab-group-detail-back"
						className={backButtonVariants({ className: "mt-4" })}
					>
						<BackButtonIcon />
						{backTarget.label}
					</Link>
				)}
			</Card>
		);
	}

	const handleSourceFilterChange = (nextSource: string) => {
		const normalized = nextSource === "all" ? undefined : nextSource;
		if (onUpdateSearch) {
			onUpdateSearch({ source: normalized });
		} else {
			setLocalSource(normalized);
		}
	};

	const handleGroupDeleted = (deletedGroupId: string) => {
		if (deletedGroupId !== group.id) return;
		setDeletingRedirect(true);
		clearIfMatches("group", deletedGroupId);
		setGroupManagerOpen(false);
		if (scopedClass) {
			void navigate({
				to: "/classes/$classId",
				params: { classId: scopedClass.id },
				search: { tab: "vocab" },
				replace: true,
			});
		} else {
			void navigate({
				to: "/vocab",
				replace: true,
			});
		}
	};

	return (
		<div data-testid="vocab-group-detail-page" className="space-y-4">
			<div>
				{scopedClass ? (
					<Link
						to="/classes/$classId"
						params={{ classId: scopedClass.id }}
						search={{ tab: "vocab" }}
						data-testid="vocab-group-detail-back"
						className={backButtonVariants()}
					>
						<BackButtonIcon />
						{backTarget.label}
					</Link>
				) : (
					<Link
						to="/vocab"
						data-testid="vocab-group-detail-back"
						className={backButtonVariants()}
					>
						<BackButtonIcon />
						{backTarget.label}
					</Link>
				)}
			</div>

			{hasStaleClassParam ? (
				<div
					data-testid="vocab-group-detail-stale-class-notice"
					className="rounded-md border border-border bg-muted/40 px-3.5 py-2 text-muted-foreground text-xs"
				>
					Lớp học trong liên kết không còn tồn tại — đang hiển thị toàn bộ bộ từ
					thuộc nhóm này.
				</div>
			) : null}

			<PageHead
				title={group.name}
				kicker={`${scopedClass ? `Lớp ${scopedClass.name} · ` : ""}Nhóm từ vựng · ${scopedGroupDecks.length} bộ từ · ${totalWords} từ`}
				action={
					<>
						{hasAnyDeckInGroup ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="vocab-group-detail-assign-class"
								aria-label={`Gán nhóm ${group.name} vào lớp`}
								onClick={() => setAssignModalOpen(true)}
							>
								Gán vào lớp
							</Button>
						) : null}
						{canCopyGroupLink ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="vocab-group-detail-copy-link"
								aria-label={
									isGroupCopied
										? `Đã sao chép link nhóm ${group.name}`
										: `Sao chép link nhóm ${group.name}`
								}
								onClick={() =>
									void copyController.copyGroupLink({
										id: group.id,
										name: group.name,
									})
								}
							>
								{isGroupCopied ? (
									<Check aria-hidden="true" className="size-3.5" />
								) : (
									<Link2 aria-hidden="true" className="size-3.5" />
								)}
								{isGroupCopied ? "Đã sao chép" : "Sao chép link"}
							</Button>
						) : null}
						{!isClassScoped && (
							<>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									data-testid="vocab-group-detail-rename"
									onClick={() => {
										setGroupManagerInitialAction({
											type: "rename",
											groupId: group.id,
										});
										setGroupManagerOpen(true);
									}}
								>
									Đổi tên
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									data-testid="vocab-group-detail-delete"
									onClick={() => {
										setGroupManagerInitialAction({
											type: "delete",
											groupId: group.id,
										});
										setGroupManagerOpen(true);
									}}
								>
									Xoá
								</Button>
							</>
						)}
					</>
				}
			/>

			<VocabDeckList
				key={group.id}
				classId={scopedClass?.id ?? null}
				lockedGroupId={group.id}
				sourceFilter={
					scopedClass ? undefined : sourceScope.effectiveSourceFilter
				}
				onSourceFilterChange={
					scopedClass ? undefined : handleSourceFilterChange
				}
				defaultSourceFilter="all"
				copyController={copyController}
			/>

			<VocabGroupManagerModal
				open={groupManagerOpen}
				initialAction={groupManagerInitialAction}
				onClose={() => {
					setGroupManagerOpen(false);
					setGroupManagerInitialAction(null);
				}}
				onGroupDeleted={handleGroupDeleted}
			/>
			<VocabAssignGroupToClassModal
				open={assignModalOpen}
				group={{ id: group.id, name: group.name }}
				initialSource={
					scopedClass
						? `class:${scopedClass.id}`
						: sourceScope.effectiveSourceFilter
				}
				onClose={() => setAssignModalOpen(false)}
			/>
		</div>
	);
}
