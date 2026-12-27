import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import type {
	CenterTeacherRow,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NO_TEACHER_IN_CENTER } from "@/components/classes/class-teacher-picker";
import { ClassTeachersModal } from "@/components/classes/class-teachers-modal";
import { PeopleQueryState } from "@/components/people/people-query-state";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { PageHead } from "@/components/ui/page-head";
import {
	assertCenterPortal,
	requireCenterPortal,
} from "@/lib/center-only-route";
import { initialsFromName } from "@/lib/initials";
import { normalizeVi } from "@/lib/normalize-vi";
import { classTeachersQueryOptions } from "@/lib/repos/class-teachers";

/** Chuẩn hóa search params: giá trị rỗng hay lạ thì bỏ khỏi địa chỉ. */
export function validatePeopleSearch(input: { q?: unknown }): { q?: string } {
	// Router đọc `?q=123` thành số.
	const q =
		typeof input.q === "string" || typeof input.q === "number"
			? String(input.q)
			: "";
	return q.trim() ? { q } : {};
}

export const Route = createFileRoute("/_auth/people/")({
	validateSearch: validatePeopleSearch,
	beforeLoad: requireCenterPortal,
	component: PeopleRoute,
});

/** Danh sách dài hơn mức này mới cần ô tìm. */
const SEARCH_THRESHOLD = 6;
const UNSTAFFED_PREVIEW = 3;

function PeopleRoute() {
	assertCenterPortal();
	const navigate = useNavigate();
	const { q: urlQuery = "" } = useSearch({ from: "/_auth/people/" });
	const query = useQuery(classTeachersQueryOptions());
	const [editing, setEditing] = useState<ClassStaffing | null>(null);
	const [showAllUnstaffed, setShowAllUnstaffed] = useState(false);
	const [search, setSearch] = useState(urlQuery);
	const lastEmitted = useRef(urlQuery);
	const { data } = query;
	const searchable = (data?.teachers.length ?? 0) > SEARCH_THRESHOLD;
	// Danh sách ngắn không có ô tìm, nên cũng không lọc theo địa chỉ.
	const needle = searchable ? normalizeVi(search.trim()) : "";

	// Địa chỉ đổi từ bên ngoài: bấm quay lại hoặc mở link được chia sẻ.
	useEffect(() => {
		if (urlQuery === lastEmitted.current) return;
		lastEmitted.current = urlQuery;
		setSearch(urlQuery);
	}, [urlQuery]);

	// Gõ xong 300 ms mới ghi lên địa chỉ, để không mất ký tự khi gõ nhanh.
	useEffect(() => {
		const timer = setTimeout(() => {
			const { q = "" } = validatePeopleSearch({ q: search });
			if (q === lastEmitted.current) return;
			lastEmitted.current = q;
			void navigate({
				to: "/people",
				search: q ? { q } : {},
				replace: true,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [search, navigate]);
	const teachers =
		data?.teachers.filter(
			(teacher) =>
				!needle ||
				normalizeVi(
					[
						teacher.name,
						teacher.email,
						...classNamesOf(teacher, data.classes),
					].join(" "),
				).includes(needle),
		) ?? [];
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
								className="font-semibold text-lg tracking-tight"
							>
								{`${unstaffed.length} lớp chưa gán giáo viên`}
							</h2>
							<p className="mb-3 text-muted-foreground text-sm">
								Lớp bạn tự dạy thì không cần gán.
							</p>
							<ul className="divide-y rounded-xl border bg-card shadow-sm">
								{(showAllUnstaffed
									? unstaffed
									: unstaffed.slice(0, UNSTAFFED_PREVIEW)
								).map((cls) => (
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
							{unstaffed.length > UNSTAFFED_PREVIEW && (
								<Button
									variant="ghost"
									size="sm"
									className="mt-1"
									aria-expanded={showAllUnstaffed}
									onClick={() => setShowAllUnstaffed((shown) => !shown)}
								>
									{showAllUnstaffed
										? "Thu gọn"
										: `Xem thêm ${unstaffed.length - UNSTAFFED_PREVIEW} lớp`}
								</Button>
							)}
						</section>
					)}
					<section aria-label="Danh sách giáo viên">
						{searchable && (
							<Input
								type="search"
								value={search}
								onChange={(event) => setSearch(event.target.value)}
								aria-label="Tìm giáo viên"
								placeholder="Tìm theo tên, email hoặc lớp"
								className="mb-3 sm:max-w-sm"
							/>
						)}
						{teachers.length === 0 ? (
							<Card role="status" className="p-6 text-muted-foreground text-sm">
								Không có giáo viên nào khớp với từ đang tìm.
							</Card>
						) : (
							<ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
								{teachers.map((teacher) => (
									<li key={teacher.userId}>
										<TeacherRow teacher={teacher} classes={data.classes} />
									</li>
								))}
							</ul>
						)}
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

function classNamesOf(
	teacher: CenterTeacherRow,
	classes: readonly ClassStaffing[],
): string[] {
	return classes
		.filter((cls) => teacher.classIds.includes(cls.classId))
		.map((cls) => cls.className);
}

function TeacherRow({
	teacher,
	classes,
}: {
	teacher: CenterTeacherRow;
	classes: readonly ClassStaffing[];
}) {
	const names = classNamesOf(teacher, classes);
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
