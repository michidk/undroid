// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Real Android browser integration check. Run one VM at a time.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';

const compiledDirectory = process.env.ANDROID_COMPILED_DATA;
const trials = process.env.ANDROID_BENCHMARK_TRIALS ?? '0';
if (!/^([0-9]|10)$/.test(trials)) throw new Error('Use 0–10 benchmark trials');
const cpus = process.env.ANDROID_GRAPHICS_CPUS ?? '1';
if (!['1', '2', '4'].includes(cpus)) throw new Error('Use 1, 2 or 4 CPUs');
const root = resolve(import.meta.dirname, '..');
const site = resolve(root, 'dist-pages');
const browser = process.env.CHROMIUM ?? Bun.which('chromium-headless') ?? Bun.which('chromium') ?? Bun.which('google-chrome');
if (!browser) throw new Error('Set CHROMIUM to a Chromium browser with WebAssembly JSPI support');
const reports = resolve(process.env.ANDROID_REPORTS ?? `${root}/vendor/android/graphics-check`);
await mkdir(reports, { recursive: true });
const build = await Bun.build({ entrypoints: [`${root}/guest/android/graphics-browser-probe.ts`], target: 'browser' });
if (!build.success) throw new AggregateError(build.logs, 'Graphics probe build failed');
const probe = build.outputs.find(output => output.path.endsWith('graphics-browser-probe.js'));
if (!probe) throw new Error('Graphics probe bundle is missing');
if (!await Bun.file(`${site}/runtime/web.mjs`).exists()) throw new Error('Build the Pages package before running the browser check');

let resolveReport: (value: unknown) => void = () => {};
const report = new Promise<unknown>(done => { resolveReport = done; });
const server = Bun.serve({
	hostname: '127.0.0.1', port: 0, idleTimeout: 120,
	async fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === '/__android_graphics_capture' && request.method === 'POST' && ['before', 'after'].includes(url.searchParams.get('name') ?? '')) {
			const data = await request.arrayBuffer();
			if (data.byteLength > 512000) return new Response('Image too large', { status: 413 });
			await writeFile(`${reports}/${url.searchParams.get('name')}.png`, new Uint8Array(data));
			return new Response('OK');
		}
		if (url.pathname === '/__android_graphics_report' && request.method === 'POST') {
			const body = await request.text();
			if (body.length > 65536) return new Response('Report too large', { status: 413 });
			const value: unknown = JSON.parse(body);
			if (!value || typeof value !== 'object' || !('stage' in value) || typeof value.stage !== 'string') return new Response('Invalid report', { status: 400 });
			console.log(value.stage);
			await writeFile(`${reports}/progress.json`, JSON.stringify(value, null, 2));
			if ('ok' in value && typeof value.ok === 'boolean') resolveReport(value);
			return new Response('OK');
		}
		if (compiledDirectory && ['/__compiled/seed.json', '/__compiled/data.tar.gz'].includes(url.pathname)) return new Response(Bun.file(resolve(compiledDirectory, url.pathname.split('/').at(-1)!)));
		if (url.pathname === '/experiments/graphics.html') return new Response(Bun.file(`${root}/guest/android/graphics-probe.html`), { headers: {
			'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
		} });
		if (url.pathname === '/experiments/graphics-browser-probe.js') return new Response(probe);
		const path = resolve(site, `.${decodeURIComponent(url.pathname)}`);
		if (!path.startsWith(site + sep)) return new Response('Forbidden', { status: 403 });
		const file = Bun.file(path);
		if (!await file.exists()) return new Response('Not found', { status: 404 });
		return new Response(file, { headers: {
			'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store',
		} });
	},
});
const profile = await mkdtemp(`${tmpdir()}/undroid-graphics-`);
const chrome = spawn(browser, [
	'--headless', '--no-sandbox', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
	'--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--user-data-dir=${profile}`,
	`http://127.0.0.1:${server.port}/experiments/graphics.html?graphics=gbm&report=1&cpus=${cpus}&trials=${trials}${compiledDirectory ? '&compiled=1' : ''}${process.env.ANDROID_GRAPHICS_PROFILE === '1' ? '&profile=1' : ''}`,
], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', data => { stderr = (stderr + String(data)).slice(-16000); });
const exited = new Promise<never>((_, reject) => {
	chrome.on('error', reject);
	chrome.on('exit', (code, signal) => reject(new Error(`Browser exited before reporting: ${code ?? signal}`)));
});
let timer: ReturnType<typeof setTimeout> | undefined;
try {
	const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Android GPU integration exceeded 15 minutes')), 900000); });
	const value = await Promise.race([report, exited, timeout]);

	await writeFile(`${reports}/result.json`, JSON.stringify(value, null, 2));
	if (!value || typeof value !== 'object' || !('ok' in value) || value.ok !== true) throw new Error('Android GPU integration failed; inspect result.json');
	console.log('PASS: Android Mesa/virgl frames, Settings input, stock Home and navigation bar. Host uses SwiftShader; this is a correctness check.');
} finally {
	clearTimeout(timer);
	if (chrome.pid) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
	await writeFile(`${reports}/browser.log`, stderr);
	await server.stop(true);
	await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
