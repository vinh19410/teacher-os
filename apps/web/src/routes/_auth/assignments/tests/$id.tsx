import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { canPublishGrade } from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useId, useState } from "react";
import { TestBuilderShell } from "@/components/assignment-tests/test-builder-shell";
import { AssignPromptToClassesModal } from "@/components/assignments/assign-prompt-to-classes-modal";
import { PrivatePartsNotice } from "@/components/content/private-parts-notice";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import {
	BANK_SEARCH,
	TESTS_SEARCH,
} from "@/components/homework-hub/homework-hub-search";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import {
	contentOwnershipLabel,
	contentReadOnlyReason,
	privateTestPrompts,
	useCanEditContent,
} from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";

export const Route = createFileRoute("/_auth/assignments/tests/$id")({
	component: EditAssignmentTestRoute,
	notFoundComponent: () => (
		<Card variant="white" className="mx-auto mt-16 max-w-md text-center">
			<p className="mb-2 text-sm">Không tìm thấy bộ đề.</p>
			<Link
				to="/assignments"
				search={BANK_SEARCH}
				className={backButtonVariants({ className: "mt-4" })}
			>
				<BackButtonIcon />
				Về trang Bài tập
			</Link>
		</Card>
	),
});

function EditAssignmentTestRoute() {
	const { id } = Route.useParams();
	const { data, refresh } = useData();
	const canEditContent = useCanEditContent();
	const noteId = useId();
	const [assignOpen, setAssignOpen] = useState(false);
	const canAssign =
		data.viewer?.role === undefined || canPublishGrade(data.viewer.role);
	const test = data.assignmentTests.find((row) => row.id === id);
	if (!test) throw notFound();
	const canEdit = canEditContent(test);
	const ownershipLabel = contentOwnershipLabel(test.ownership);
	const privatePrompts = privateTestPrompts(test, data.assignmentPrompts);
	return (
		<div>
			<nav
				aria-label="Breadcrumb"
				className="mb-4 flex flex-wrap items-center gap-2 text-muted-foreground text-sm"
			>
				<Link
					to="/assignments"
					search={BANK_SEARCH}
					className={backButtonVariants()}
				>
					<BackButtonIcon />
					Bài tập
				</Link>
				<span aria-hidden="true">›</span>
				<Link
					to="/assignments"
					search={TESTS_SEARCH}
					className="rounded-xs underline-offset-3 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					Bộ đề
				</Link>
				<span aria-hidden="true">›</span>
				<span>{test.title}</span>
			</nav>
			<PageHead
				title={test.title}
				lead={
					canEdit
						? "Chỉnh sửa thông tin bộ đề và các part đã gán. Kỹ năng cố định theo parts đã có; thay đổi part lưu ngay vào bộ đề."
						: contentReadOnlyReason(test.ownership)
				}
				action={
					<>
						<ShareToBankButton
							kind="test"
							item={test}
							blockedNoteId={privatePrompts.length > 0 ? noteId : undefined}
							onShared={refresh}
						/>
						{canAssign && !canEdit && (
							<Button type="button" onClick={() => setAssignOpen(true)}>
								Giao cho lớp
							</Button>
						)}
					</>
				}
			/>
			{ownershipLabel && (
				<p className="-mt-2 mb-4 text-muted-foreground text-sm">
					{ownershipLabel}
				</p>
			)}
			<PrivatePartsNotice
				noteId={noteId}
				item={test}
				kind="prompt"
				parts={privatePrompts}
				label="Đề riêng trong bộ đề"
				explanation={`Bộ đề còn ${privatePrompts.length} đề riêng. Hãy đưa từng đề dưới đây vào kho chung trước, rồi mới đưa được bộ đề.`}
				onShared={refresh}
			/>
			{canEdit ? (
				<TestBuilderShell
					key={test.id}
					mode="edit"
					test={test}
					onAssign={canAssign ? () => setAssignOpen(true) : undefined}
				/>
			) : (
				<Card variant="white" className="max-w-2xl">
					<h2 className="font-semibold text-base">Các phần trong bộ đề</h2>
					<ol className="mt-2 divide-y divide-border">
						{test.parts.map((part) => (
							<li key={part.part} className="py-2 text-sm">
								{data.assignmentPrompts.find((p) => p.id === part.promptId)
									?.title ?? "Đề không còn trong kho"}
							</li>
						))}
					</ol>
				</Card>
			)}
			<AssignPromptToClassesModal
				open={assignOpen}
				test={test}
				classes={data.classes ?? []}
				classAssignments={data.classAssignments ?? []}
				onClose={() => setAssignOpen(false)}
				onAssigned={() => setAssignOpen(false)}
			/>
		</div>
	);
}
