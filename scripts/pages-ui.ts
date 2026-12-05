// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { cp, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
export async function buildPagesUI(): Promise<void> {
	const worker = await readFile(`${root}/node_modules/coi-serviceworker/coi-serviceworker.js`, 'utf8');
	if (!worker.includes('fetch(request)') || !worker.includes('.catch((e) => console.error(e))')) throw new Error('Review the COI worker integration after upgrading coi-serviceworker');
	const isolationWorker = worker.replace('fetch(request)', 'self.androidAssetFetch(request, { waitUntil: work => event.waitUntil(work) })')
		.replace('.catch((e) => console.error(e))', `.catch((error) => {
			console.error('[Undroid worker] fetch failed', { path: new URL(request.url).pathname, error });
			return Response.error();
		})`);
	await Bun.write(`${root}/dist-pages/coi-serviceworker.js`, `if (typeof window === 'undefined') importScripts('./asset-cache.js');\n${isolationWorker}`);
	const cacheBuild = await Bun.build({ entrypoints: [`${root}/pages/asset-cache.ts`], outdir: `${root}/dist-pages`, target: 'browser', format: 'iife', minify: true });
	if (!cacheBuild.success) throw new AggregateError(cacheBuild.logs, 'Android cache worker build failed');
	const result = await Bun.build({ entrypoints: [`${root}/pages/main.ts`], outdir: `${root}/dist-pages`, target: 'browser', minify: true, naming: '[name].[ext]', define: { 'process.env.NODE_ENV': '"production"' } });
	if (!result.success) throw new AggregateError(result.logs, 'Pages UI build failed');
	const compiler = Bun.spawn(['bun', 'x', '--no-install', '@tailwindcss/cli', '-i', 'pages/style.css', '-o', 'dist-pages/style.css', '--minify'], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
	if (await compiler.exited !== 0) throw new Error('Pages styles build failed');
	await cp(`${root}/pages/index.html`, `${root}/dist-pages/index.html`);
	await cp(`${root}/THIRD-PARTY.md`, `${root}/dist-pages/THIRD-PARTY.md`);
	await mkdir(`${root}/dist-pages/licenses`, { recursive: true });
	await cp(`${root}/pages/licenses/shadcn.txt`, `${root}/dist-pages/licenses/shadcn.txt`);
	for (const [name, file] of [['react', 'LICENSE'], ['react-dom', 'LICENSE'], ['radix-ui', 'LICENSE'], ['lucide-react', 'LICENSE'], ['clsx', 'license'], ['tailwind-merge', 'LICENSE.md'], ['class-variance-authority', 'LICENSE']]) {
		await cp(`${root}/node_modules/${name}/${file}`, `${root}/dist-pages/licenses/${name}.txt`);
	}
}
if (import.meta.main) await buildPagesUI();
