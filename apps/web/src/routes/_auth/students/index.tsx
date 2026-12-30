import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { AddStudentModal } from "@/components/modals/add-student-modal";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { DataTable } from "@/components/ui/data-table";
import { PageHead } from "@/components/ui/page-head";
import { Tag } from "@/components/ui/tag";
import { useIsClassScoped } from "@/lib/class-scope";
import { useData } from "@/lib/data-store";
import { classMeta } from "@/lib/mock-data";
import { PORTAL } from "@/lib/portal";
import { classesByStudent } from "@/lib/repos/enrollments";
import { useStudents } from "@/lib/repos/use-students";
import {
	isPackageEndingSoon,
	summarizeStudentAttention,
} from "@/lib/tuition-from-kernel";
export const Route = createFileRoute("/_auth/students/")({
	component: StudentsRoute,
});

const DEBT_FILTER = "Nợ học phí";
const FILTERS = ["Tất cả", "Sắp hết buổi", DEBT_FILTER, "Viết", "Nói"];
const FILTER_TAGS: Record<string, string[]> = {
	Viết: ["IELTS Writing", "Writing", "Viết"],
	Nói: ["IELTS Speaking", "Speaking", "Nói"],
};

function StudentsRoute() {
	const navigate = useNavigate();
	const { students } = useStudents();
	const { data } = useData();
	const [filter, setFilter] = useState("Tất cả");
	const [addModalOpen, setAddModalOpen] = useState(false);
	const attention = summarizeStudentAttention(students, data.invoices);
	// Giáo viên đứng lớp không nhận hóa đơn, nên không được suy ra "không ai nợ".
	const isClassScoped = useIsClassScoped();
	const lead = isClassScoped
		? attention.endingSoonCount > 0
			? `${attention.endingSoonCount} sắp hết gói`
			: "Học viên của các lớp bạn được phân công"
		: attention.lead;

	const list = students.filter((s) => {
		if (filter === "Tất cả") return true;
		if (filter === DEBT_FILTER) return attention.debtStudentIds.has(s.id);
		if (filter === "Sắp hết buổi") return isPackageEndingSoon(s);
		const tags = FILTER_TAGS[filter] ?? [filter];
		return s.tags.some((t) => tags.includes(t));
	});
	return (
		<div>
			<PageHead
				kicker={`${students.length} học viên`}
				title="Học viên"
				lead={lead}
				action={
					isClassScoped ? undefined : (
						<Button variant="primary" onClick={() => setAddModalOpen(true)}>
							<Plus className="h-4 w-4" />
							Thêm học viên
						</Button>
					)
				}
			/>

			<div className="mb-6">
				<ChipFilter
					options={
						isClassScoped
							? FILTERS.filter((option) => option !== DEBT_FILTER)
							: FILTERS
					}
					value={filter}
					onChange={setFilter}
				/>
			</div>

			{students.length === 0 ? (
				<Card
					variant="white"
					className="p-8 text-center"
					data-testid="students-empty-state"
				>
					<h2 className="font-semibold text-lg">Chưa có học viên nào</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						{isClassScoped
							? "Học viên hiện ở đây sau khi chủ trung tâm phân công lớp cho bạn và xếp học viên vào lớp."
							: PORTAL === "center"
								? "Thêm học viên để xếp lớp, ghi học phí và giao bài tập."
								: "Thêm học viên thủ công để quản lý lớp học, học phí, bài tập ngay lập tức, hoặc học viên tự đăng ký trên student portal sẽ tự động xuất hiện tại đây."}
					</p>
					{!isClassScoped && (
						<div className="mt-4 flex justify-center">
							<Button variant="primary" onClick={() => setAddModalOpen(true)}>
								<Plus className="h-4 w-4" />
								Thêm học viên
							</Button>
						</div>
					)}
				</Card>
			) : list.length === 0 ? (
				<Card variant="white" className="p-8 text-center">
					<p className="text-muted-foreground text-xs">
						Không có học viên nào phù hợp với bộ lọc.
					</p>
				</Card>
			) : (
				<Card variant="white" className="p-0">
					<DataTable
						headers={["Học viên", "Lớp học", "Tags"]}
						emptyMessage="Chưa có học viên."
						rows={list.map((s) => {
							const classes = classesByStudent(data, s.id);
							return {
								onClick: () =>
									navigate({
										to: "/students/$studentId",
										params: { studentId: s.id },
									}),
								cells: [
									<div className="flex items-center gap-3" key="name">
										<Avatar text={s.avatar} size="sm" />
										<div>
											<div className="font-semibold text-sm">{s.name}</div>
											<div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
												<span>
													{s.phone || s.email || "Chưa có SĐT / Email"}
												</span>
												{!s.email && (
													<Badge
														variant="muted"
														className="px-1.5 py-0 text-[10px]"
													>
														Chưa liên kết Portal
													</Badge>
												)}
											</div>
										</div>
									</div>,
									<div key="classes" className="flex flex-col gap-1">
										{classes.length > 0 ? (
											classes.map((c) => (
												<div key={c.id}>
													<div className="flex items-center gap-1.5 font-medium text-sm">
														{c.name}
														{c.enrollmentStatus === "invited" && (
															<Badge
																variant="warn"
																className="px-1.5 py-0 text-[10px]"
															>
																Đã mời
															</Badge>
														)}
													</div>
													<div className="text-muted-foreground text-xs">
														{classMeta(c)}
													</div>
												</div>
											))
										) : (
											<span className="text-muted-foreground text-xs">
												Chưa có lớp
											</span>
										)}
									</div>,
									<div key="tags" className="flex flex-wrap gap-1">
										{s.tags.map((t) => (
											<Tag key={t}>{t}</Tag>
										))}
									</div>,
								],
							};
						})}
					/>
				</Card>
			)}

			{!isClassScoped && (
				<AddStudentModal
					open={addModalOpen}
					onClose={() => setAddModalOpen(false)}
				/>
			)}
		</div>
	);
}
