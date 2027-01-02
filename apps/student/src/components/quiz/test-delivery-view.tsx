import { Link } from "@tanstack/react-router";
import type {
	StudentAssignment,
	StudentTestDeliveryResponse,
} from "@teacher-os/api/contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { ArrowRight } from "lucide-react";
import { MilestoneLockedNotice } from "@/components/class/milestone-lock";
import { Badge } from "@/components/ui/badge";
import {
	type DerivedAssignmentStatus,
	deriveAssignmentStatus,
} from "@/lib/assignment-status";
import { cn } from "@/lib/cn";
import { formatAssignmentSkillLabel } from "@/lib/student-overview-selectors";
import {
	lockedParts,
	nextPendingPart,
	testDeliveryPath,
} from "@/lib/test-delivery";

function statusTone(status: DerivedAssignmentStatus["status"]): string {
	switch (status) {
		case "overdue":
			return "border-danger/30 bg-danger-soft text-danger";
		case "due-soon":
			return "border-warn/30 bg-warn-soft text-warn";
		case "graded":
			return "border-success/30 bg-success-soft text-success";
		default:
			return "border-border bg-muted text-muted-foreground";
	}
}

/** Các phần của một bộ đề: làm và nộp riêng từng phần, mỗi phần có điểm riêng. */
export function TestDeliveryView({
	delivery,
	todayISO,
	nowMs,
}: {
	delivery: StudentTestDeliveryResponse;
	todayISO: string;
	nowMs: number;
}) {
	const parts = delivery.assignments;
	const done = parts.filter((part) => part.submittedAt).length;
	const next = nextPendingPart(parts);
	const locked = lockedParts(parts);
	const first = parts[0];
	const dueText = first
		? deriveAssignmentStatus(first, todayISO, nowMs).dueText
		: "";

	return (
		<div data-testid="student-test-page" className="space-y-6">
			{first?.classId ? (
				<Link
					to="/classes/$classId"
					params={{ classId: first.classId }}
					className={backButtonVariants({ className: "min-w-0 max-w-full" })}
				>
					<BackButtonIcon />
					<span className="truncate">Quay lại {first.className ?? "lớp"}</span>
				</Link>
			) : (
				<Link to="/assignments" className={backButtonVariants()}>
					<BackButtonIcon />
					Quay lại bài tập
				</Link>
			)}

			<header className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6">
				<h1 className="break-words font-semibold text-foreground text-xl tracking-tight">
					{delivery.title}
				</h1>
				<p className="mt-1.5 text-muted-foreground text-sm tabular-nums">
					{[`Đã nộp ${done}/${parts.length + locked} phần`, dueText]
						.filter(Boolean)
						.join(" · ")}
				</p>
				<p className="mt-3 max-w-[60ch] text-muted-foreground text-sm">
					{next
						? "Mỗi phần được làm và nộp riêng. Nộp xong một phần, bạn làm tiếp phần sau."
						: locked > 0
							? `Còn ${locked} phần đang khóa. Các phần đã nộp vẫn xem lại được.`
							: "Bạn đã nộp tất cả các phần. Mỗi phần có điểm riêng."}
				</p>
			</header>

			{locked > 0 && <MilestoneLockedNotice />}

			<section aria-label="Các phần của bộ đề">
				<ol className="divide-y divide-border rounded-xl border bg-card shadow-sm">
					{parts.map((part, index) => (
						<TestPartRow
							key={part.id}
							part={part}
							number={index + 1}
							returnTo={testDeliveryPath(delivery.key)}
							isNext={part.id === next?.id}
							todayISO={todayISO}
							nowMs={nowMs}
						/>
					))}
				</ol>
			</section>
		</div>
	);
}

function TestPartRow({
	part,
	number,
	returnTo,
	isNext,
	todayISO,
	nowMs,
}: {
	part: StudentAssignment;
	number: number;
	returnTo: string;
	isNext: boolean;
	todayISO: string;
	nowMs: number;
}) {
	const derived = deriveAssignmentStatus(part, todayISO, nowMs);
	const score = part.objectiveScore;
	const meta = [
		`Phần ${number}`,
		formatAssignmentSkillLabel(part.skill),
		score ? `Đúng ${score.correctCount}/${score.totalQuestions} câu` : null,
	].filter(Boolean);

	return (
		<li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
			<div className="min-w-0">
				<p className="text-muted-foreground text-xs tabular-nums">
					{meta.join(" · ")}
				</p>
				<h2 className="mt-0.5 break-words font-medium text-foreground text-sm">
					{part.title}
				</h2>
			</div>
			<div className="flex shrink-0 flex-wrap items-center gap-3">
				<Badge
					variant="outline"
					className={cn(
						"whitespace-normal text-left tabular-nums",
						statusTone(derived.status),
					)}
				>
					{derived.statusLabel}
				</Badge>
				<Link
					to="/learn/quizzes/$assignmentId"
					params={{ assignmentId: part.id }}
					search={{ returnTo }}
					aria-label={`${part.submittedAt ? "Xem lại kết quả" : "Làm bài"}: Phần ${number}, ${part.title}`}
					className={buttonVariants({
						variant: isNext ? "default" : "outline",
						size: "sm",
					})}
				>
					{part.submittedAt ? "Xem lại" : "Làm bài"}
				</Link>
			</div>
		</li>
	);
}

/** Lối đi tiếp ở trang kết quả của một phần trong bộ đề. */
export function TestNextStep({
	delivery,
}: {
	delivery: StudentTestDeliveryResponse;
}) {
	const next = nextPendingPart(delivery.assignments);
	const done = delivery.assignments.filter((part) => part.submittedAt).length;
	const nextNumber =
		delivery.assignments.findIndex((part) => part.id === next?.id) + 1;
	return (
		<section
			aria-label="Bộ đề đang làm"
			data-testid="test-next-step"
			className="mb-6 flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
		>
			<div className="min-w-0">
				<p className="break-words font-medium text-foreground text-sm">
					{delivery.title}
				</p>
				<p className="mt-0.5 break-words text-muted-foreground text-xs tabular-nums">
					{`Đã nộp ${done}/${delivery.assignments.length} phần`}
					{next ? ` · Tiếp theo: Phần ${nextNumber}, ${next.title}` : ""}
				</p>
			</div>
			<div className="flex shrink-0 flex-wrap gap-2">
				<Link
					to="/learn/tests/$deliveryKey"
					params={{ deliveryKey: delivery.key }}
					className={buttonVariants({
						variant: next ? "outline" : "default",
						size: "sm",
					})}
				>
					Về bộ đề
				</Link>
				{next && (
					<Link
						to="/learn/quizzes/$assignmentId"
						params={{ assignmentId: next.id }}
						search={{ returnTo: testDeliveryPath(delivery.key) }}
						className={buttonVariants({ size: "sm" })}
					>
						Làm phần tiếp theo
						<ArrowRight aria-hidden="true" className="size-3.5" />
					</Link>
				)}
			</div>
		</section>
	);
}

export function TestDeliveryNotFound() {
	return (
		<div className="flex flex-col items-center justify-center rounded-xl border bg-card px-6 py-14 text-center shadow-sm">
			<h1 className="font-semibold text-foreground text-xl tracking-tight">
				Không tìm thấy bộ đề
			</h1>
			<p className="mt-2 max-w-[44ch] text-muted-foreground text-sm">
				Giáo viên đã thu hồi bộ đề này, hoặc bộ đề không được giao cho bạn.
			</p>
			<div className="mt-5">
				<Link to="/assignments" className={backButtonVariants()}>
					<BackButtonIcon />
					Quay lại bài tập
				</Link>
			</div>
		</div>
	);
}
