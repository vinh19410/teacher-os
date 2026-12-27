import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { OrgMergeSource } from "@teacher-os/api/org-merge-contracts";
import { Input } from "@teacher-os/ui/components/web-kit/field";
import { useEffect, useState } from "react";
import { QuerySection } from "@/components/centers/center-ui";
import { mergeSourcesQueryOptions } from "@/lib/repos/org-merge";
import { formatCount } from "./merge-details";

const radioClass =
	"mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
/** Người đã chọn; khi mở lại một lần xem trước thì chưa có số lớp, số học viên. */
export type ChosenSource = Pick<
	OrgMergeSource,
	"orgId" | "teacherName" | "teacherEmail"
> &
	Partial<OrgMergeSource>;

/** Danh sách ngắn hơn thế này thì nhìn là thấy, không cần ô tìm. */
const SEARCH_FROM = 7;
const SEARCH_DELAY_MS = 300;
const SEARCH_MAX = 200;

/**
 * Chọn giáo viên cần gộp. Máy chủ tìm trong tất cả và chỉ trả về phần đầu, nên không
 * lọc lại ở đây: người không có trong phần đó sẽ trông như không tồn tại.
 */
export function SourcePicker({
	value,
	disabled,
	onChange,
}: {
	value: ChosenSource | null;
	disabled: boolean;
	onChange: (source: ChosenSource) => void;
}) {
	const [typed, setTyped] = useState("");
	const [search, setSearch] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
		return () => clearTimeout(timer);
	}, [typed]);
	const everyone = useQuery(mergeSourcesQueryOptions(""));
	const found = useQuery({
		...mergeSourcesQueryOptions(search),
		placeholderData: keepPreviousData,
	});
	const searchable =
		everyone.data !== undefined &&
		(everyone.data.truncated || everyone.data.sources.length >= SEARCH_FROM);
	const searching = found.isPlaceholderData || typed.trim() !== search;

	return (
		<fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
			<legend className="mb-2 font-medium text-sm leading-none">
				Giáo viên
			</legend>
			{searchable && (
				<Input
					type="search"
					aria-label="Tìm giáo viên theo tên hoặc email"
					placeholder="Tìm theo tên hoặc email"
					maxLength={SEARCH_MAX}
					value={typed}
					onChange={(event) => setTyped(event.target.value)}
				/>
			)}
			<QuerySection
				query={found}
				loadingText="Đang tải danh sách giáo viên…"
				errorText="Không tải được danh sách giáo viên."
			>
				{({ sources, truncated }) => {
					// Người đã chọn vẫn thấy được khi lời tìm mới không có họ.
					const listed: ChosenSource[] =
						value && !sources.some(({ orgId }) => orgId === value.orgId)
							? [value, ...sources]
							: sources;
					if (listed.length === 0 && search === "") {
						return (
							<p className="text-muted-foreground text-sm">
								Không còn giáo viên nào có không gian riêng để gộp.
							</p>
						);
					}
					return (
						<>
							{listed.length > 0 && (
								<div className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border">
									{listed.map((source) => (
										<label
											key={source.orgId}
											className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-muted/40 has-[:checked]:bg-muted"
										>
											<input
												type="radio"
												name="merge-source"
												className={radioClass}
												checked={source.orgId === value?.orgId}
												onChange={() => onChange(source)}
											/>
											<span className="min-w-0 flex-1">
												<span className="block break-words font-medium">
													{source.teacherName}
												</span>
												<span className="block break-all text-muted-foreground text-xs">
													{source.teacherEmail}
												</span>
												{source.classCount !== undefined && (
													<span className="block text-muted-foreground text-xs tabular-nums">
														{source.classCount} lớp · {source.studentCount} học
														viên
													</span>
												)}
											</span>
										</label>
									))}
								</div>
							)}
							<p role="status" className="text-sm empty:hidden">
								{searching
									? "Đang tìm…"
									: sources.length === 0
										? "Không có giáo viên nào khớp."
										: truncated
											? `Chỉ hiện ${formatCount(sources.length)} giáo viên đầu theo tên, còn người khác không có ở đây. Gõ ${search ? "thêm" : "một phần"} tên hoặc email để tìm đúng người.`
											: ""}
							</p>
						</>
					);
				}}
			</QuerySection>
		</fieldset>
	);
}
