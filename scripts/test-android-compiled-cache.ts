// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Real browser IndexedDB round trip; does not launch Android or touch its data disk.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const browser = process.env.CHROMIUM ?? Bun.which('chromium-headless') ?? Bun.which('chromium') ?? Bun.which('google-chrome');
if (!browser) throw new Error('Set CHROMIUM to a Chromium browser');
const build = await Bun.build({ entrypoints: ['guest/android/compiled-data.ts'], target: 'browser' });
if (!build.success || !build.outputs[0]) throw new AggregateError(build.logs, 'Cache test bundle failed');
let finish: (value: string) => void = () => {};
const report = new Promise<string>(resolve => { finish = resolve; });
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
	const path = new URL(request.url).pathname;
	if (path === '/cache.js') return new Response(build.outputs[0], { headers: { 'Content-Type': 'text/javascript' } });
	if (path === '/report') { finish(await request.text()); return new Response('OK'); }
	return new Response(`<!doctype html><script type="module">
import { saveCompiledData, loadCompiledData, clearCompiledData } from '/cache.js';
const check = (value, message) => { if (!value) throw new Error(message); };
try {
 const bytes = Uint8Array.of(31,139,8,0,3,7,9);
 await clearCompiledData();
 check(await loadCompiledData('build-a') === undefined, 'empty cache');
 await saveCompiledData('build-a', new Blob([bytes]));
 check(String(await loadCompiledData('build-a')) === String(bytes), 'bytes survive separate DB connections');
 check(await loadCompiledData('build-b') === undefined, 'build isolation');
 await saveCompiledData('build-b', new Blob([bytes]));
 check(await loadCompiledData('build-a') === undefined, 'only latest configuration retained');
 await clearCompiledData('build-a');
 check(!!await loadCompiledData('build-b'), 'targeted clear preserves other identity');
 const db = await new Promise((resolve,reject) => { const r=indexedDB.open('undroid-compiled-apps-v1',1); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
 await new Promise((resolve,reject) => { const t=db.transaction('artifacts','readwrite'); t.objectStore('artifacts').put({version:1,data:new Blob([bytes]),sha256:'0'.repeat(64)},'build-b'); t.oncomplete=resolve; t.onabort=()=>reject(t.error); });
 db.close();
 let rejected=false; try { await loadCompiledData('build-b'); } catch { rejected=true; }
 check(rejected,'corrupt data rejected');
 await clearCompiledData();
 check(await loadCompiledData('build-b') === undefined, 'clear all');
 await fetch('/report',{method:'POST',body:'PASS: browser IndexedDB round trip, identity isolation, replacement, corruption rejection and clearing'});
} catch(error) { await fetch('/report',{method:'POST',body:String(error.stack || error)}); }
</script>`, { headers: { 'Content-Type': 'text/html' } });
} });
const profile = await mkdtemp(`${tmpdir()}/undroid-cache-`);
const chrome = spawn(browser, ['--headless', '--no-sandbox', '--no-first-run', `--user-data-dir=${profile}`, `http://127.0.0.1:${server.port}/`], { detached: true, stdio: 'ignore' });
let timer: ReturnType<typeof setTimeout> | undefined;
try {
	const result = await Promise.race([report, new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('Browser cache test timed out')), 30000);
		chrome.on('error', reject);
		chrome.on('exit', code => reject(new Error(`Browser exited: ${code}`)));
	})]);
	if (!result.startsWith('PASS:')) throw new Error(result);
	console.log(result);
} finally {
	clearTimeout(timer);
	if (chrome.pid) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
	await server.stop(true);
	await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
