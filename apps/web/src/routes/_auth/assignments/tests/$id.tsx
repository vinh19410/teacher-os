import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { TestBuilderShell } from "@/components/assignment-tests/test-builder-shell";
import { BANK_SEARCH } from "@/components/homework-hub/homework-hub-search";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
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
	const { data } = useData();
	const test = data.assignmentTests.find((row) => row.id === id);
	if (!test) throw notFound();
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
				<span>{test.title}</span>
			</nav>
			<PageHead
				title={test.title}
				lead="Chỉnh sửa thông tin bộ đề và các part đã gán. Kỹ năng cố định theo parts đã có; thay đổi part lưu ngay vào bộ đề."
			/>
			<TestBuilderShell mode="edit" test={test} />
		</div>
	);
}
