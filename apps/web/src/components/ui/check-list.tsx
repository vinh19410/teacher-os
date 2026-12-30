import { type ReactNode, useId, useState } from "react";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { normalizeVi } from "@/lib/normalize-vi";

export interface CheckListItem {
	id: string;
	label: string;
	hint?: string;
	disabled?: boolean;
}

/** Danh sách dài hơn mức này mới cần ô tìm. */
const SEARCH_THRESHOLD = 6;

/** Chọn nhiều mục trong một danh sách, có ô tìm khi danh sách dài. */
export function CheckList({
	legend,
	help,
	searchLabel,
	items,
	value,
	onChange,
	disabled = false,
	empty,
}: {
	legend: string;
	help?: string;
	searchLabel: string;
	items: readonly CheckListItem[];
	value: readonly string[];
	onChange: (next: string[]) => void;
	disabled?: boolean;
	/** Hiện khi không có mục nào để chọn. */
	empty: ReactNode;
}) {
	const helpId = useId();
	const [query, setQuery] = useState("");
	const needle = normalizeVi(query.trim());
	const visible = items.filter(
		(item) =>
			!needle ||
			normalizeVi(`${item.label} ${item.hint ?? ""}`).includes(needle),
	);
	const selected = new Set(value);

	return (
		<fieldset
			disabled={disabled}
			aria-describedby={help ? helpId : undefined}
			className="m-0 min-w-0 border-0 p-0"
		>
			<legend className="mb-1.5 p-0 font-medium text-sm">
				{legend}
				{value.length > 0 && (
					<span className="font-normal text-muted-foreground">
						{` · đã chọn ${value.length}`}
					</span>
				)}
			</legend>
			{help && (
				<p id={helpId} className="mb-2 text-muted-foreground text-xs">
					{help}
				</p>
			)}
			{items.length === 0 ? (
				<div className="rounded-md bg-muted p-3 text-muted-foreground text-sm">
					{empty}
				</div>
			) : (
				<>
					{items.length > SEARCH_THRESHOLD && (
						<Input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							// Enter ở ô tìm không được gửi cả form đang chứa danh sách.
							onKeyDown={(event) => {
								if (event.key === "Enter") event.preventDefault();
							}}
							aria-label={searchLabel}
							placeholder={searchLabel}
							className="mb-2"
						/>
					)}
					<ul className="max-h-56 overflow-y-auto rounded-md border p-1">
						{visible.length === 0 && (
							<li className="p-2 text-muted-foreground text-sm">
								Không tìm thấy kết quả phù hợp.
							</li>
						)}
						{visible.map((item) => (
							<li key={item.id}>
								<label
									className={cn(
										"flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
										item.disabled && "cursor-not-allowed opacity-60",
									)}
								>
									<input
										type="checkbox"
										className="size-4 shrink-0 accent-primary outline-none"
										checked={selected.has(item.id)}
										disabled={item.disabled}
										onChange={(event) =>
											onChange(
												event.target.checked
													? [...value, item.id]
													: value.filter((id) => id !== item.id),
											)
										}
									/>
									<span className="min-w-0">
										<span className="block break-words [overflow-wrap:anywhere]">
											{item.label}
										</span>
										{item.hint && (
											<span className="block break-words text-muted-foreground text-xs [overflow-wrap:anywhere]">
												{item.hint}
											</span>
										)}
									</span>
								</label>
							</li>
						))}
					</ul>
				</>
			)}
		</fieldset>
	);
}
