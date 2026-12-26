import { collapseWhitespace } from "../rich-text";

export interface TableStemRef {
	row: number;
	col: number;
	rowTitle: string;
	colTitle: string;
}

const TABLE_STEM_PATTERN = /^\[table\]\s*r(\d+)\s*c(\d+):\s*([^/]*)\/(.*)$/s;

/** Parse the `[table] r{row} c{col}: <row title> / <col title>` stem prefix. */
export function parseTableStem(stem: string): TableStemRef | null {
	const match = TABLE_STEM_PATTERN.exec(stem.trim());
	if (!match) return null;
	return {
		row: Number(match[1]),
		col: Number(match[2]),
		rowTitle: (match[3] ?? "").trim(),
		colTitle: (match[4] ?? "").trim(),
	};
}

/**
 * Câu hỏi dạng một dòng text cho bảng đáp án. Stem là text thuần như trên màn
 * làm bài, nên KHÔNG gỡ thẻ HTML: gỡ thẻ sẽ nuốt mất chữ ở câu như
 * "x < 5 và y > 3".
 */
export function quizStemText(stem: string): string {
	const table = parseTableStem(stem);
	if (!table) return collapseWhitespace(stem);
	const cell = `Hàng ${table.row} — Cột ${table.col}`;
	return table.rowTitle || table.colTitle
		? collapseWhitespace(`${cell}: ${table.rowTitle} / ${table.colTitle}`)
		: cell;
}
