import { cn } from "@teacher-os/ui/lib/utils";
import {
	Children,
	cloneElement,
	type InputHTMLAttributes,
	isValidElement,
	type ReactElement,
	type ReactNode,
	type Ref,
	type SelectHTMLAttributes,
	type TextareaHTMLAttributes,
	useId,
} from "react";

// Control v2 (design `inputCls`): viền + shadow nhẹ, focus ring 3px.
// `text-base md:text-sm` chặn iOS tự zoom khi focus input < 16px.
export const inputCls =
	"flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input-surface";

// Native `<input type="date">` breaks under `display: flex` in Chromium: the
// user-agent shadow container shrinks to content width and pulls the calendar
// icon next to the date text. Restoring `block` lets the shadow box span the
// full input width so the calendar icon stays flush right and vertically
// centered, while keeping WebKit date text left-aligned.
export const dateInputCls =
	"block [&::-webkit-date-and-time-value]:text-left [&::-webkit-calendar-picker-indicator]:cursor-pointer";

export function Field({
	label,
	help,
	error,
	htmlFor,
	required,
	children,
}: {
	label: string;
	help?: string;
	error?: string;
	htmlFor?: string;
	required?: boolean;
	children: ReactNode;
}) {
	const id = useId();
	// Single-control usage gets the label target id injected; anything else
	// (multi-child layouts) renders untouched rather than dropping children.
	const child = Children.toArray(children)[0];
	const single = Children.count(children) === 1 && isValidElement(child);
	const childProps = single
		? (child.props as Record<string, unknown>)
		: undefined;
	const childId = childProps?.id as string | undefined;
	const target = htmlFor ?? childId ?? id;

	const isRequired =
		required ??
		(typeof label === "string" && label.includes("*")) ??
		Boolean(childProps?.required || childProps?.["aria-required"]);

	const errorId = error ? `${target}-error` : undefined;
	const helpId = help ? `${target}-help` : undefined;
	const describedByParts = [
		errorId,
		helpId,
		typeof childProps?.["aria-describedby"] === "string"
			? childProps["aria-describedby"]
			: undefined,
	].filter(Boolean);
	const describedBy =
		describedByParts.length > 0 ? describedByParts.join(" ") : undefined;

	const control = single
		? cloneElement(child as ReactElement<Record<string, unknown>>, {
				id: target,
				...(isRequired ? { required: true, "aria-required": true } : {}),
				...(error ? { "aria-invalid": true } : {}),
				...(describedBy ? { "aria-describedby": describedBy } : {}),
			})
		: children;
	return (
		<div className="flex flex-col gap-2">
			<label
				id={`${target}-label`}
				htmlFor={target}
				className="font-medium text-sm leading-none"
			>
				{label}
			</label>
			{control}
			{help && (
				<span id={helpId} className="text-muted-foreground text-xs">
					{help}
				</span>
			)}
			{error && (
				<span
					id={errorId}
					role="alert"
					aria-live="polite"
					className="text-destructive text-xs"
				>
					{error}
				</span>
			)}
		</div>
	);
}

export function Input({
	className,
	id,
	ref,
	type,
	...props
}: InputHTMLAttributes<HTMLInputElement> & {
	/** React 19 ref-as-prop (imperative focus, e.g. TOS-8 auto-advance anchor). */
	ref?: Ref<HTMLInputElement>;
}) {
	return (
		<input
			id={id}
			ref={ref}
			type={type}
			className={cn(inputCls, type === "date" && dateInputCls, className)}
			{...props}
		/>
	);
}

export function Select({
	className,
	id,
	children,
	...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
	// Chevron native vẽ bằng `.select-chevron` (#542); `pr-9` giữ chỗ cho mũi
	// tên — twMerge giữ cả `px-3` và `pr-9`, `pr-9` thắng phần phải nhờ thứ tự
	// emit CSS của Tailwind (`pr` emit sau `px`); caller vẫn override được.
	// Lưu ý: caller truyền `px-*`/`p-*` trong className sẽ xoá `pr-9` (twMerge)
	// và chevron đè chữ — hiện không có callsite nào làm vậy.
	return (
		<select
			id={id}
			className={cn(inputCls, "select-chevron pr-9", className)}
			{...props}
		>
			{children}
		</select>
	);
}

export function Textarea({
	className,
	id,
	ref,
	...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
	/** React 19 ref-as-prop (imperative focus & cursor insertion). */
	ref?: Ref<HTMLTextAreaElement>;
}) {
	return (
		<textarea
			id={id}
			ref={ref}
			className={cn(inputCls, "min-h-20 resize-y leading-[1.5]", className)}
			{...props}
		/>
	);
}
