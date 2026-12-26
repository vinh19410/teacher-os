/**
 * Quét tĩnh mã nguồn để biết mỗi route phía giáo viên nhận những trường nào có
 * thể mang ID trong query và body: mọi trường kiểu chuỗi hoặc danh sách chuỗi,
 * không chỉ trường có tên `*Id`. Chỉ dùng trong test: Hono không cho biết handler
 * đọc schema nào, nên đây là cách duy nhất để một trường mới thêm vào schema làm
 * test đỏ ngay cả khi không ai viết test cho trường đó.
 *
 * Bộ quét lấy tập cha (mọi schema mà handler nhắc tới, đi theo cả hàm trợ giúp
 * nhận `c`), nên có thể đòi khai báo thừa nhưng không bỏ sót.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ts from "typescript";
import { ID_FIELD_PATTERN } from "./require-route-scope";

const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete", "all"]);

/** Kiểu zod không bao giờ chứa ID; kiểu lạ được coi là có thể chứa. */
const NON_ID_ZOD_TYPES = new Set([
	"number",
	"int",
	"boolean",
	"stringbool",
	"bigint",
	"date",
	"iso",
	"null",
	"undefined",
	"void",
	"never",
	"literal",
	"enum",
	"nativeEnum",
	// Trường con của object được xét riêng từng trường.
	"object",
	"strictObject",
	"looseObject",
	"discriminatedUnion",
]);

/** Hàm truyền vào các bước này đọc dữ liệu đã parse, không khai báo thêm trường. */
const ZOD_CALLBACK_METHODS = new Set([
	"refine",
	"superRefine",
	"transform",
	"check",
	"overwrite",
	"catch",
	"default",
]);

export interface ScannedRoute {
	/** `METHOD /api/...` đúng như Hono đăng ký. */
	key: string;
	/** Tên trường mà handler đọc từ query hoặc body và có thể mang ID. */
	fields: Set<string>;
}

type FunctionNode =
	| ts.FunctionDeclaration
	| ts.ArrowFunction
	| ts.FunctionExpression;

type Resolved =
	| { kind: "function"; node: FunctionNode }
	| { kind: "value"; node: ts.Expression };

function isFunctionNode(node: ts.Node): node is FunctionNode {
	return (
		ts.isFunctionDeclaration(node) ||
		ts.isArrowFunction(node) ||
		ts.isFunctionExpression(node)
	);
}

function unwrap(expression: ts.Expression): ts.Expression {
	let current = expression;
	while (
		ts.isParenthesizedExpression(current) ||
		ts.isAsExpression(current) ||
		ts.isSatisfiesExpression(current) ||
		ts.isNonNullExpression(current)
	) {
		current = current.expression;
	}
	return current;
}

export class RouteIdScanner {
	private readonly files = new Map<string, ts.SourceFile>();
	private readonly topLevel = new Map<string, Resolved | null>();

	/**
	 * @param packageRoots tiền tố module trong repo → thư mục nguồn.
	 * @param overrides nội dung thay thế theo đường dẫn (dùng để tự kiểm bộ quét).
	 */
	constructor(
		private readonly packageRoots: ReadonlyMap<string, string>,
		private readonly overrides: ReadonlyMap<string, string> = new Map(),
	) {}

	scan(entryFile: string, entryFunction: string): Map<string, ScannedRoute> {
		const routes = new Map<string, ScannedRoute>();
		const entry = this.lookupTopLevel(this.load(entryFile), entryFunction);
		if (entry?.kind !== "function") {
			throw new Error(`không tìm thấy hàm ${entryFunction}`);
		}
		this.scanRouter(entry.node, "", new Map(), routes);
		return routes;
	}

	private load(path: string): ts.SourceFile {
		const cached = this.files.get(path);
		if (cached) return cached;
		const text = this.overrides.get(path) ?? readFileSync(path, "utf8");
		const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
		this.files.set(path, file);
		return file;
	}

	private resolveModule(from: string, specifier: string): string | null {
		let base: string | null = null;
		if (specifier.startsWith(".")) {
			base = resolve(dirname(from), specifier);
		} else {
			for (const [prefix, root] of this.packageRoots) {
				if (specifier.startsWith(`${prefix}/`)) {
					base = resolve(root, specifier.slice(prefix.length + 1));
				}
			}
		}
		if (base === null) return null;
		return (
			[base, `${base}.ts`, `${base}/index.ts`].find(
				(candidate) => candidate.endsWith(".ts") && existsSync(candidate),
			) ?? null
		);
	}

	private lookupTopLevel(file: ts.SourceFile, name: string): Resolved | null {
		const key = `${file.fileName}#${name}`;
		const cached = this.topLevel.get(key);
		if (cached !== undefined) return cached;
		const found = this.findTopLevel(file, name);
		this.topLevel.set(key, found);
		return found;
	}

	private findTopLevel(file: ts.SourceFile, name: string): Resolved | null {
		const local = this.lookupInStatements(file.statements, name);
		if (local) return local;
		for (const statement of file.statements) {
			const isReExport = ts.isExportDeclaration(statement);
			if (!isReExport && !ts.isImportDeclaration(statement)) continue;
			const specifier = statement.moduleSpecifier;
			if (!specifier || !ts.isStringLiteral(specifier)) continue;
			const bindings = isReExport
				? statement.exportClause
				: statement.importClause?.namedBindings;
			let imported: string | null = null;
			if (
				bindings &&
				(ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
			) {
				const match = bindings.elements.find((el) => el.name.text === name);
				if (match) imported = (match.propertyName ?? match.name).text;
			} else if (isReExport && !bindings) {
				imported = name;
			}
			if (imported === null) continue;
			const target = this.resolveModule(file.fileName, specifier.text);
			if (!target) continue;
			const found = this.lookupTopLevel(this.load(target), imported);
			if (found) return found;
		}
		return null;
	}

	private lookupInStatements(
		statements: ts.NodeArray<ts.Statement>,
		name: string,
	): Resolved | null {
		for (const statement of statements) {
			if (
				ts.isFunctionDeclaration(statement) &&
				statement.name?.text === name &&
				statement.body
			) {
				return { kind: "function", node: statement };
			}
			if (!ts.isVariableStatement(statement)) continue;
			for (const declaration of statement.declarationList.declarations) {
				if (
					!ts.isIdentifier(declaration.name) ||
					declaration.name.text !== name ||
					!declaration.initializer
				) {
					continue;
				}
				const value = unwrap(declaration.initializer);
				return isFunctionNode(value)
					? { kind: "function", node: value }
					: { kind: "value", node: value };
			}
		}
		return null;
	}

	/** Tra định danh theo phạm vi từ vựng, dừng khi bị tham số che. */
	private resolveIdentifier(identifier: ts.Identifier): Resolved | null {
		const name = identifier.text;
		let node: ts.Node | undefined = identifier.parent;
		while (node) {
			if (ts.isBlock(node)) {
				const found = this.lookupInStatements(node.statements, name);
				if (found) return found;
			} else if (isFunctionNode(node)) {
				const shadowed = node.parameters.some(
					(param) => ts.isIdentifier(param.name) && param.name.text === name,
				);
				if (shadowed) return null;
			} else if (ts.isSourceFile(node)) {
				return this.lookupTopLevel(node, name);
			}
			node = node.parent;
		}
		return null;
	}

	private staticPath(
		node: ts.Expression | undefined,
		env: ReadonlyMap<string, string>,
	): string | null {
		if (!node) return null;
		if (ts.isStringLiteralLike(node)) return node.text;
		if (ts.isTemplateExpression(node)) {
			let out = node.head.text;
			for (const span of node.templateSpans) {
				const value = ts.isIdentifier(span.expression)
					? env.get(span.expression.text)
					: undefined;
				if (value === undefined) return null;
				out += value + span.literal.text;
			}
			return out;
		}
		return null;
	}

	private scanRouter(
		router: FunctionNode,
		prefix: string,
		env: ReadonlyMap<string, string>,
		routes: Map<string, ScannedRoute>,
	): void {
		const visit = (node: ts.Node): void => {
			if (ts.isCallExpression(node)) {
				if (this.scanRouterCall(node, prefix, env, routes)) return;
			}
			ts.forEachChild(node, visit);
		};
		if (router.body) visit(router.body);
	}

	private scanRouterCall(
		call: ts.CallExpression,
		prefix: string,
		env: ReadonlyMap<string, string>,
		routes: Map<string, ScannedRoute>,
	): boolean {
		const callee = call.expression;
		if (ts.isPropertyAccessExpression(callee)) {
			const method = callee.name.text;
			const path = this.staticPath(call.arguments[0], env);
			if (path === null) return false;
			if (method === "route") {
				const child = call.arguments[1];
				if (child && ts.isCallExpression(child)) {
					const factory = ts.isIdentifier(child.expression)
						? this.resolveIdentifier(child.expression)
						: null;
					if (factory?.kind === "function") {
						this.scanRouter(
							factory.node,
							joinPath(prefix, path),
							new Map(),
							routes,
						);
					}
				}
				return true;
			}
			if (!ROUTE_METHODS.has(method) || !path.startsWith("/")) return false;
			if (call.arguments.length < 2) return false;
			const key = `${method.toUpperCase()} ${joinPath(prefix, path)}`;
			const fields = routes.get(key)?.fields ?? new Set<string>();
			const visited = new Set<ts.Node>();
			for (const handler of call.arguments.slice(1)) {
				const target = unwrap(handler);
				if (isFunctionNode(target)) {
					this.scanHandler(target, fields, visited);
				} else if (ts.isIdentifier(target)) {
					const resolved = this.resolveIdentifier(target);
					if (resolved?.kind === "function") {
						this.scanHandler(resolved.node, fields, visited);
					}
				}
			}
			routes.set(key, { key, fields });
			return true;
		}
		// `const routes = createListRoutes(deps, load)`: hàm dựng sẵn vài route.
		if (ts.isIdentifier(callee)) {
			const target = this.resolveIdentifier(callee);
			if (
				target?.kind === "function" &&
				target.node.body?.getText().includes("new Hono")
			) {
				this.scanRouter(target.node, prefix, env, routes);
				return true;
			}
		}
		// `mountX(router, { basePath: "..." })`: router con dùng chung handler.
		if (ts.isIdentifier(callee) && call.arguments.length > 1) {
			const options = call.arguments[1];
			if (options && ts.isObjectLiteralExpression(options)) {
				const childEnv = new Map<string, string>();
				for (const property of options.properties) {
					if (
						ts.isPropertyAssignment(property) &&
						ts.isStringLiteralLike(property.initializer)
					) {
						childEnv.set(property.name.getText(), property.initializer.text);
					}
				}
				const target = this.resolveIdentifier(callee);
				if (childEnv.has("basePath") && target?.kind === "function") {
					this.scanRouter(target.node, prefix, childEnv, routes);
					return true;
				}
			}
		}
		return false;
	}

	private scanHandler(
		handler: FunctionNode,
		fields: Set<string>,
		visited: Set<ts.Node>,
	): void {
		if (visited.has(handler) || !handler.body) return;
		visited.add(handler);
		const visit = (node: ts.Node): void => {
			if (ts.isCallExpression(node)) {
				const callee = node.expression;
				const [first] = node.arguments;
				if (
					ts.isPropertyAccessExpression(callee) &&
					(callee.name.text === "query" || callee.name.text === "queries") &&
					callee.expression.getText().endsWith("c.req") &&
					first &&
					ts.isStringLiteralLike(first)
				) {
					fields.add(first.text);
				}
				const receivesContext = node.arguments.some(
					(arg) => ts.isIdentifier(arg) && arg.text === "c",
				);
				if (receivesContext && ts.isIdentifier(callee)) {
					const target = this.resolveIdentifier(callee);
					if (target?.kind === "function") {
						this.scanHandler(target.node, fields, visited);
					}
				}
			}
			if (ts.isIdentifier(node) && isReference(node)) {
				const target = this.resolveIdentifier(node);
				if (target?.kind === "value" && isSchemaExpression(node, target.node)) {
					this.collectSchemaFields(target.node, fields, visited);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(handler.body);
	}

	/** Giá trị của schema này có thể là chuỗi hoặc chứa chuỗi hay không. */
	private mayHoldString(
		expression: ts.Expression,
		visited: ReadonlySet<ts.Node> = new Set(),
	): boolean {
		const node = unwrap(expression);
		if (visited.has(node)) return false;
		const seen = new Set(visited).add(node);
		const check = (target: ts.Node | undefined) =>
			target !== undefined &&
			ts.isExpression(target) &&
			this.mayHoldString(target, seen);

		if (ts.isIdentifier(node)) {
			const target = this.resolveIdentifier(node);
			if (target?.kind === "value") return check(target.node);
			if (target?.kind === "function") return this.returnsString(target, check);
			return true;
		}
		if (ts.isPropertyAccessExpression(node)) {
			return node.expression.getText().endsWith(".shape");
		}
		if (!ts.isCallExpression(node)) return false;

		// Đi ngược chuỗi `z.string().trim().max(3)` về lời gọi gốc.
		const chain: { name: string; args: ts.NodeArray<ts.Expression> }[] = [];
		let current: ts.Expression = node;
		for (;;) {
			if (
				ts.isCallExpression(current) &&
				ts.isPropertyAccessExpression(current.expression)
			) {
				chain.unshift({
					name: current.expression.name.text,
					args: current.arguments,
				});
				current = unwrap(current.expression.expression);
			} else if (ts.isPropertyAccessExpression(current)) {
				if (current.expression.getText().endsWith(".shape")) return true;
				chain.unshift({ name: current.name.text, args: node.arguments });
				current = unwrap(current.expression);
			} else break;
		}
		if (
			chain.some(
				({ name, args }) =>
					(name === "or" || name === "pipe" || name === "and") &&
					check(args[0]),
			)
		) {
			return true;
		}
		if (!ts.isIdentifier(current) || current.text !== "z") {
			if (!ts.isCallExpression(current)) return check(current);
			const target = ts.isIdentifier(current.expression)
				? this.resolveIdentifier(current.expression)
				: null;
			return target?.kind === "function"
				? this.returnsString(target, check) || current.arguments.some(check)
				: true;
		}
		const root = chain[0]?.name === "coerce" ? chain[1] : chain[0];
		if (!root) return true;
		if (root.name === "array") return check(root.args[0]);
		if (root.name === "preprocess") return check(root.args[1]);
		if (root.name === "union" || root.name === "tuple") {
			const [members] = root.args;
			return members && ts.isArrayLiteralExpression(members)
				? members.elements.some(check)
				: true;
		}
		return !NON_ID_ZOD_TYPES.has(root.name);
	}

	private returnsString(
		target: { node: FunctionNode },
		check: (node: ts.Node | undefined) => boolean,
	): boolean {
		const { body } = target.node;
		if (!body) return true;
		if (!ts.isBlock(body)) return check(body);
		return body.statements.some(
			(statement) =>
				ts.isReturnStatement(statement) && check(statement.expression),
		);
	}

	private collectSchemaFields(
		schema: ts.Node,
		fields: Set<string>,
		visited: Set<ts.Node>,
	): void {
		if (visited.has(schema)) return;
		visited.add(schema);
		const visit = (node: ts.Node, inCallback = false): void => {
			// `.omit({ classId: true })` bỏ trường của schema gốc.
			if (
				ts.isCallExpression(node) &&
				ts.isPropertyAccessExpression(node.expression) &&
				node.expression.name.text === "omit"
			) {
				const kept = new Set<string>();
				this.collectSchemaFields(
					node.expression.expression,
					kept,
					new Set(visited),
				);
				const [omitted] = node.arguments;
				if (omitted && ts.isObjectLiteralExpression(omitted)) {
					for (const property of omitted.properties) {
						if (property.name) kept.delete(property.name.getText());
					}
				}
				for (const field of kept) fields.add(field);
				return;
			}
			if (
				(ts.isPropertyAssignment(node) ||
					ts.isShorthandPropertyAssignment(node)) &&
				(ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) &&
				(ID_FIELD_PATTERN.test(node.name.text) ||
					(!inCallback && this.mayHoldString(propertyValue(node))))
			) {
				fields.add(node.name.text);
			}
			if (ts.isIdentifier(node) && isReference(node)) {
				const target = this.resolveIdentifier(node);
				if (target?.kind === "value") {
					this.collectSchemaFields(target.node, fields, visited);
				} else if (target?.kind === "function" && target.node.body) {
					this.collectSchemaFields(target.node.body, fields, visited);
				}
			}
			const isCallbackStep =
				ts.isCallExpression(node) &&
				ts.isPropertyAccessExpression(node.expression) &&
				ZOD_CALLBACK_METHODS.has(node.expression.name.text);
			ts.forEachChild(node, (child) =>
				visit(
					child,
					inCallback ||
						(isCallbackStep && node.arguments.some((arg) => arg === child)),
				),
			);
		};
		visit(schema);
	}
}

function propertyValue(
	node: ts.PropertyAssignment | ts.ShorthandPropertyAssignment,
): ts.Expression {
	return ts.isPropertyAssignment(node) ? node.initializer : node.name;
}

function joinPath(prefix: string, path: string): string {
	const joined = `${prefix.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
	return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

/** Loại tên thuộc tính và khóa object, chỉ giữ định danh thật sự được đọc. */
function isReference(node: ts.Identifier): boolean {
	const parent = node.parent;
	if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
	if (ts.isPropertyAssignment(parent)) return parent.initializer === node;
	return !(
		ts.isBindingElement(parent) ||
		ts.isParameter(parent) ||
		(ts.isVariableDeclaration(parent) && parent.name === node)
	);
}

function isSchemaExpression(
	name: ts.Identifier,
	value: ts.Expression,
): boolean {
	// Schema phản hồi mô tả dữ liệu gửi ra, không phải dữ liệu nhận vào.
	if (/ResponseSchema$/.test(name.text)) return false;
	return /Schema$/i.test(name.text) || /^z\s*\./.test(value.getText());
}
