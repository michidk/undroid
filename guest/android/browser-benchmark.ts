// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import type { KernelHandle } from '../../js/web.ts';
import { resolveAndroidHome } from './interaction.ts';
import { clickAndroidHome } from './home-input.ts';

type Rect = { x: number; y: number; width: number; height: number };
/** Opt-in real Settings workload. Timings stop at visible content changes;
 * activity/text checks run afterwards and reject fast but incorrect responses. */
export async function benchmarkAndroidBrowser({ exec, android, vm, canvas, signal, trials, note }: {
	exec: (command: string) => Promise<string>; android: string;
	vm: KernelHandle; canvas: HTMLCanvasElement;
	signal: AbortSignal; trials: number; note: (stage: string) => void;
}) {
	const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
	const scratch = document.createElement('canvas');
	const context = scratch.getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('Benchmark readback canvas unavailable');
	if (!vm.evdev) throw new Error('Native Android input is unavailable');
	const evdev = vm.evdev;
	const homeComponent = await resolveAndroidHome({ exec, android });
	const homePackage = homeComponent.split('/')[0]!;
	const pixels = (rect: Rect) => {
		scratch.width = rect.width; scratch.height = rect.height;
		context.drawImage(canvas, rect.x * canvas.width / 360, rect.y * canvas.height / 640, rect.width * canvas.width / 360, rect.height * canvas.height / 640, 0, 0, rect.width, rect.height);
		return context.getImageData(0, 0, rect.width, rect.height).data;
	};
	const content = { x: 32, y: 80, width: 296, height: 480 };
	const changed = async (before: Uint8ClampedArray, rect: Rect, started: number, threshold = 300) => {
		while (performance.now() - started < 60000) {
			signal.throwIfAborted();
			const after = pixels(rect); let count = 0;
			for (let i = 0; i < after.length; i += 4) if (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2]) count++;
			if (count > threshold) return performance.now() - started;
			await pause(25);
		}
		for (const [name, data] of [['before', before], ['after', pixels(rect)]] as const) {
			context.putImageData(new ImageData(new Uint8ClampedArray(data), rect.width, rect.height), 0, 0);
			const image = await new Promise<Blob | null>(resolve => scratch.toBlob(resolve));
			if (image) await fetch(`/__android_graphics_capture?name=${name}`, { method: 'POST', body: image });
		}
		throw new Error('Benchmark input produced no visible content response within 60 seconds');
	};
	const click = async (x: number, y: number) => {
		evdev.moveTo(x / 360, y / 640);
		evdev.tabletButton(0x110, true);
		await pause(50);
		evdev.tabletButton(0x110, false);
	};
	const key = (code: number, pressed: boolean) => evdev.key(code, pressed);
	const wheel = (amount: number) => {
		const rect = canvas.getBoundingClientRect();
		canvas.dispatchEvent(new WheelEvent('wheel', {
			clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 420 / 640,
			deltaY: amount, bubbles: true, cancelable: true,
		}));
	};
	const tree = async () => {
		const xml = await exec(`${android}sh -s <<'ANDROID_UI_DUMP'
set -eu
# app_process needs Android's ART and storage environment.
# nsenter changes namespaces, not environment variables.
zygote=$(pidof zygote64); set -- $zygote
tr '\\000' '\\n' < /proc/$1/environ > /data/local/tmp/undroid-ui-env
while IFS= read -r entry; do
 case "$entry" in EXTERNAL_STORAGE=*|ANDROID_STORAGE=*|EMULATED_STORAGE_SOURCE=*|EMULATED_STORAGE_TARGET=*|BOOTCLASSPATH=*|DEX2OATBOOTCLASSPATH=*|ANDROID_ROOT=*|ANDROID_DATA=*|ANDROID_ART_ROOT=*|ANDROID_I18N_ROOT=*|ANDROID_TZDATA_ROOT=*|ANDROID_RUNTIME_ROOT=*) export "$entry";; esac
done < /data/local/tmp/undroid-ui-env
rm -f /data/local/tmp/undroid-ui-env /data/local/tmp/undroid-benchmark.xml
if ! /system/bin/uiautomator dump --compressed /data/local/tmp/undroid-benchmark.xml > /data/local/tmp/undroid-ui-dump.log 2>&1 || [ ! -s /data/local/tmp/undroid-benchmark.xml ]; then
 cat /data/local/tmp/undroid-ui-dump.log >&2
 logcat -d -t 60 -v brief >&2
 exit 1
fi
cat /data/local/tmp/undroid-benchmark.xml
ANDROID_UI_DUMP`);
		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		if (doc.querySelector('parsererror')) throw new Error('Invalid Android UI hierarchy');
		return Array.from(doc.querySelectorAll('node'));
	};
	const waitTree = async (ready: (nodes: Element[]) => boolean, description: string) => {
		const deadline = performance.now() + 60000;
		let nodes: Element[] = [];
		do {
			nodes = await tree();
			if (ready(nodes)) return nodes;
			await pause(200);
		} while (performance.now() < deadline);
		throw new Error(`${description}: ${nodes.map(node => node.outerHTML).join(' ').slice(0, 4000)}`);
	};
	const bounds = (node: Element | undefined): Rect => {
		const match = node?.getAttribute('bounds')?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
		if (!match) throw new Error('Benchmark control missing from Android UI');
		const [x, y, right, bottom] = match.slice(1).map(Number);
		if (x === undefined || y === undefined || right === undefined || bottom === undefined || right <= x || bottom <= y) throw new Error('Invalid Android control bounds');
		return { x: x * 360 / canvas.width, y: y * 640 / canvas.height, width: Math.round((right - x) * 360 / canvas.width), height: Math.round((bottom - y) * 640 / canvas.height) };
	};
	const home = async () => {
		const before = pixels(content), started = performance.now();
		await clickAndroidHome({ evdev, height: canvas.height, density: canvas.width * 160 / 360 });
		const response = await changed(before, content, started);
		await exec(`for i in $(seq 40); do
if ${android}dumpsys activity activities | grep topResumedActivity | grep -Fq '${homePackage}/' && ${android}dumpsys -t 5 activity ${homeComponent} | grep -q 'View Hierarchy:'; then exit 0; fi
sleep .2; done; exit 1`);
		return response;
	};
	const results = [];
	// Let startup services settle, then discard a complete warm-up workload.
	note('Settling Android before the benchmark');
	await pause(15000);
	if (!(await exec(`${android}dumpsys activity activities | grep topResumedActivity`)).includes(`${homePackage}/`)) throw new Error('Benchmark must start from the verified launcher');
	for (let trial = 0; trial <= trials; trial++) {
		note(`${trial === 0 ? 'Warm-up' : `Trial ${trial}/${trials}`}: Settings opening`);
		const before = pixels(content), started = performance.now();
		const opening = exec(`${android}am start -W -f 0x14000000 -a android.settings.SETTINGS`);
		const settingsResponseMs = await changed(before, content, started);
		await opening;
		let nodes = await tree();
		const search = bounds(nodes.find(node => /search_action_bar/.test(node.getAttribute('resource-id') ?? '') || /^Search settings$/i.test(node.getAttribute('text') ?? '')));
		note(`Trial ${trial}: scrolling`);
		const scrollBefore = pixels(content), scrollStarted = performance.now();
		wheel(240);
		const scrollResponseMs = await changed(scrollBefore, content, scrollStarted);
		await pause(700);
		const scrolled = await tree();
		if (scrolled.map(node => [node.getAttribute('text'), node.getAttribute('bounds')].join(':')).join('|') === nodes.map(node => [node.getAttribute('text'), node.getAttribute('bounds')].join(':')).join('|')) throw new Error('Scroll did not change Android UI content');
		wheel(-240); await pause(700);
		note(`Trial ${trial}: keyboard input`);
		await click(search.x + search.width / 2, search.y + search.height / 2);
		nodes = await waitTree(nodes => nodes.some(node => node.getAttribute('resource-id') === 'android:id/search_src_text'), 'Search input did not become ready');
		const field = bounds(nodes.find(node => node.getAttribute('resource-id') === 'android:id/search_src_text'));
		await click(field.x + field.width / 2, field.y + field.height / 2);
		key(29, true); key(30, true); key(30, false); key(29, false); key(14, true); key(14, false);
		await pause(300);
		await waitTree(nodes => nodes.some(node => node.getAttribute('resource-id') === 'android:id/search_src_text' && ['', 'Search…'].includes(node.getAttribute('text') ?? '')), 'Search field did not reset before timing');
		const typingBefore = pixels(field), typingStarted = performance.now();
		for (const code of [17, 23, 33, 23]) { key(code, true); key(code, false); }
		const typingResponseMs = await changed(typingBefore, field, typingStarted, 50);
		await waitTree(nodes => nodes.some(node => node.getAttribute('resource-id') === 'android:id/search_src_text' && node.getAttribute('text')?.toLowerCase() === 'wifi'), 'Keyboard input did not enter the expected text');
		note(`Trial ${trial}: Home navigation`);
		const homeResponseMs = await home();
		if (trial > 0) results.push({ trial, settingsResponseMs, scrollResponseMs, typingResponseMs, homeResponseMs });
		if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors) throw new Error('Graphics errors during benchmark');
	}
	return { pollingMs: 25, warmupTrials: 1, results, errors: 0,
		note: 'Visible first response to native evdev scroll, key and Home input; Settings is opened by an Android activity command. UI hierarchy work is excluded from response timings. One warmed session per configuration.' };
}
