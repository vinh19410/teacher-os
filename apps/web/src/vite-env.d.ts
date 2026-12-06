/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

declare module "virtual:changelog-raw" {
	const content: string;
	export default content;
}
