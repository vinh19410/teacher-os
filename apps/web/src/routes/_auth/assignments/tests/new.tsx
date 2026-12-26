import { createFileRoute, Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { TestBuilderShell } from "@/components/assignment-tests/test-builder-shell";
import { ImportWithAiButton } from "@/components/exam-import/import-with-ai-button";
import { BANK_SEARCH } from "@/components/homework-hub/homework-hub-search";
import { PageHead } from "@/components/ui/page-head";
import { useIsClassScoped } from "@/lib/class-scope";

export const Route = createFileRoute("/_auth/assignments/tests/new")({
	component: NewAssignmentTestRoute,
});

function NewAssignmentTestRoute() {
	const isClassScoped = useIsClassScoped();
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
				<span>Full test mới</span>
			</nav>
			<PageHead
				title="Soạn bộ đề full test"
				lead="Ghép các part IELTS thành một bộ đề trọn vẹn — chọn part từ ngân hàng hoặc soạn mới ngay trong slot. Số câu chạy liên tục theo số câu thật của từng part."
				action={isClassScoped ? undefined : <ImportWithAiButton />}
			/>
			<TestBuilderShell mode="create" />
		</div>
	);
}
