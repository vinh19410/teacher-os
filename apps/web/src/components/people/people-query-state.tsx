import type { UseQueryResult } from "@tanstack/react-query";
import type { CenterClassTeachersResponse } from "@teacher-os/api/class-teacher-contracts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { classTeachersErrorMessage } from "@/lib/repos/class-teachers";

/** Phần thân của trang giáo viên khi danh sách chưa đọc được. */
export function PeopleQueryState({
	query,
}: {
	query: UseQueryResult<CenterClassTeachersResponse>;
}) {
	if (!query.isError) {
		return (
			<Card className="p-6">
				<p role="status" className="text-muted-foreground text-sm">
					Đang tải danh sách giáo viên…
				</p>
			</Card>
		);
	}
	return (
		<Card
			role="alert"
			className="flex flex-wrap items-center justify-between gap-3 p-6"
		>
			<p className="min-w-0 flex-1 basis-60 text-sm">
				{classTeachersErrorMessage(
					query.error,
					[],
					"Chưa tải được danh sách giáo viên. Kiểm tra kết nối mạng rồi thử lại.",
				)}
			</p>
			<Button
				variant="outline"
				size="sm"
				onClick={() => void query.refetch()}
				disabled={query.isFetching}
			>
				Thử lại
			</Button>
		</Card>
	);
}
