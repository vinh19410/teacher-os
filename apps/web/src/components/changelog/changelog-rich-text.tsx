import { Fragment, type ReactNode } from "react";
import {
	type InlineToken,
	tokenizeInlineMarkdown,
} from "@/lib/changelog-parser";

function renderTokenList(tokens: InlineToken[], prefix: string): ReactNode[] {
	return tokens.map((token, idx) => {
		const key = `${prefix}-${idx}`;
		switch (token.type) {
			case "text":
				return <Fragment key={key}>{token.value}</Fragment>;
			case "code":
				return (
					<code
						key={key}
						className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground [overflow-wrap:anywhere]"
					>
						{token.value}
					</code>
				);
			case "bold":
				return (
					<strong key={key} className="font-semibold text-foreground">
						{renderTokenList(token.children, key)}
					</strong>
				);
			case "italic":
				return (
					<em key={key} className="italic">
						{renderTokenList(token.children, key)}
					</em>
				);
			case "issueRef":
				return (
					<span
						key={key}
						className="font-mono text-muted-foreground text-xs tabular-nums"
					>
						{token.value}
					</span>
				);
			default: {
				const _exhaustive: never = token;
				return _exhaustive;
			}
		}
	});
}

export function ChangelogRichText({ text }: { text: string }) {
	const tokens = tokenizeInlineMarkdown(text);
	return <>{renderTokenList(tokens, "tok")}</>;
}
