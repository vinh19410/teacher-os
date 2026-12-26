declare module "*?url" {
	const src: string;
	export default src;
}

interface ImportMetaEnv {
	readonly VITE_SERVER_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
