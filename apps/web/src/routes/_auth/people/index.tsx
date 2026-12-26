import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type {
	CenterTeacherRow,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { NO_TEACHER_IN_CENTER } from "@/components/classes/class-teacher-picker";
import { ClassTeachersModal } from "@/components/classes/class-teachers-modal";
import { PeopleQueryState } from "@/components/people/people-query-state";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { requireCenterPortal } from "@/lib/center-only-route";
import { initialsFromName } from "@/lib/initials";
import { classTeachersQueryOptions } from "@/lib/repos/class-teachers";

export const Route = createFileRoute("/_auth/people/")({
	beforeLoad: requireCenterPortal,
	component: PeopleRoute,
});

function PeopleRoute() {
	const query = useQuery(classTeachersQueryOptions());
	const [editing, setEditing] = useState<ClassStaffing | null>(null);
	const { data } = query;
	const unstaffed =
		data?.classes.filter(
			(cls) => cls.classStatus === "active" && cls.teacherIds.length === 0,
		) ?? [];

	return (
		<div>
			<PageHead
				kicker={data ? `${data.teachers.length} giáo viên` : undefined}
				title="Giáo viên"
				lead="Giáo viên đứng lớp của trung tâm. Mỗi người chỉ thấy các lớp được gán."
			/>
			{!data ? (
				<PeopleQueryState query={query} />
			) : data.teachers.length === 0 ? (
				<Card className="p-8 text-center" data-testid="people-empty-state">
					<h2 className="font-semibold text-lg">Chưa có giáo viên nào</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						{NO_TEACHER_IN_CENTER} Người đã nhận lời mời sẽ hiện ở đây để bạn
						gán vào lớp.
					</p>
				</Card>
			) : (
				<div className="space-y-8">
					{unstaffed.length > 0 && (
						<section aria-labelledby="unstaffed-title">
							<h2
								id="unstaffed-title"
								className="mb-3 font-semibold text-lg tracking-tight"
							>
								{`${unstaffed.length} lớp chưa có giáo viên`}
							</h2>
							<ul className="divide-y rounded-xl border bg-card shadow-sm">
								{unstaffed.map((cls) => (
									<li
										key={cls.classId}
										className="flex flex-wrap items-center justify-between gap-3 p-4"
									>
										<span className="min-w-0 break-words font-medium [overflow-wrap:anywhere]">
											{cls.className}
										</span>
										<Button
											variant="outline"
											size="sm"
											aria-label={`Gán giáo viên cho lớp ${cls.className}`}
											onClick={() => setEditing(cls)}
										>
											Gán giáo viên
										</Button>
									</li>
								))}
							</ul>
						</section>
					)}
					<section aria-label="Danh sách giáo viên">
						<ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
							{data.teachers.map((teacher) => (
								<li key={teacher.userId}>
									<TeacherRow teacher={teacher} classes={data.classes} />
								</li>
							))}
						</ul>
					</section>
				</div>
			)}
			{editing && data && (
				<ClassTeachersModal
					staffing={editing}
					teachers={data.teachers}
					onClose={() => setEditing(null)}
				/>
			)}
		</div>
	);
}

function TeacherRow({
	teacher,
	classes,
}: {
	teacher: CenterTeacherRow;
	classes: readonly ClassStaffing[];
}) {
	const names = classes
		.filter((cls) => teacher.classIds.includes(cls.classId))
		.map((cls) => cls.className);
	return (
		<Link
			to="/people/$teacherId"
			params={{ teacherId: teacher.userId }}
			className="flex items-center gap-4 p-4 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
		>
			<Avatar text={initialsFromName(teacher.name)} src={teacher.image} />
			<span className="min-w-0 flex-1">
				<span className="flex flex-wrap items-center gap-2">
					<span className="min-w-0 break-words font-medium [overflow-wrap:anywhere]">
						{teacher.name}
					</span>
					{teacher.suspended && <Badge variant="muted">Tạm ngưng</Badge>}
				</span>{" "}
				<span className="block truncate text-muted-foreground text-sm">
					{teacher.email}
				</span>{" "}
				<span className="mt-1 block break-words text-sm [overflow-wrap:anywhere]">
					{names.length > 0
						? `${names.length} lớp: ${names.join(", ")}`
						: "Chưa được gán lớp nào"}
				</span>
			</span>
			<ChevronRight
				aria-hidden="true"
				className="size-4 shrink-0 text-muted-foreground"
			/>
		</Link>
	);
}
