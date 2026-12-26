import { useMemo } from "react";
import { ChipFilter } from "@/components/ui/chip-filter";
import { useData } from "@/lib/data-store";
import { ALL_CLASSES_LABEL, buildHubClassOptions } from "./homework-hub-search";

/** Nhóm chip "Lớp" dùng chung cho hai khung nhìn "Cần chấm" và "Đã giao". */
export function HubClassFilter({
	classId,
	counts,
	onChange,
	namesById,
}: {
	classId?: string;
	/** classId → số dòng khớp nếu bấm chip đó. */
	counts: ReadonlyMap<string, number>;
	onChange: (classId: string | undefined) => void;
	/** Lớp có dữ liệu ngoài các bài đã giao, kèm tên để hiện khi lớp đã bị xóa. */
	namesById?: ReadonlyMap<string, string>;
}) {
	const { data } = useData();
	const options = useMemo(() => {
		const withData = new Map<string, string | undefined>(namesById ?? []);
		for (const ca of data.classAssignments ?? []) {
			if (!withData.has(ca.classId)) withData.set(ca.classId, undefined);
		}
		return buildHubClassOptions(data.classes ?? [], withData, classId);
	}, [data.classes, data.classAssignments, namesById, classId]);

	if (options.length === 0) return null;

	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<span className="font-medium text-muted-foreground text-xs">Lớp</span>
			<ChipFilter
				ariaLabel="Lớp"
				options={[ALL_CLASSES_LABEL, ...options.map((o) => o.label)]}
				value={
					options.find((o) => o.id === classId)?.label ?? ALL_CLASSES_LABEL
				}
				onChange={(label) =>
					onChange(options.find((o) => o.label === label)?.id)
				}
				counts={Object.fromEntries(
					options.map((o) => [o.label, counts.get(o.id) ?? 0]),
				)}
			/>
		</div>
	);
}
