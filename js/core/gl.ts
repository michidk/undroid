// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Android virtio-gpu rendering through virglrenderer on WebGL2.

import { GpuRenderer, type GpuRendererCore, type GpuRendererStats, type VirglGpuApi } from "./gl-gpu.ts";

export interface GlOptions {
	/**
	 * The wasm renderer: the emscripten module virgl.mjs (with virgl.wasm
	 * next to it). Default: the one next to the SDK's web entry
	 * (dist/virgl.mjs, export `undroid/virgl.mjs`).
	 */
	module?: string | URL;
	/**
	 * Load the renderer (fetch and compile the module, make its WebGL2
	 * context) before the kernel boots, as the guest's first GL use would,
	 * so that a failure shows up front (`ready` rejects). Default false: on
	 * the guest's first virtio-gpu capset or 3D command, which then waits for it; `status` and `load()` tell
	 * and start it.
	 */
	eager?: boolean;
	/** Wait for all submitted GPU work at every fenced command. Default false. */
	strictWaits?: boolean;
}

/** createKernel's `gl`: true, or options. */
export type GlOption = boolean | GlOptions;

/** Counters for the Android virtio-gpu renderer. */
export interface GlStats {
	gpu?: GpuRendererStats;
}

/** Where the renderer is (KernelHandle.gl.status). */
export interface GlRendererStatus {
	/**
	 * "idle": not loaded yet, it loads on the guest's first GL use; "loading"
	 * (also a new renderer after a loss); "ready"; "lost": the browser
	 * dropped its WebGL2 context, the GL programs that were running fail and
	 * must be restarted, and the guest's next GL use makes a new renderer
	 * (`error` says why the last try failed, if one did); "failed": it cannot
	 * be had (`error` says why), and the guest's GL programs get no renderer
	 * (with virtio-gpu, Mesa falls back to software rendering).
	 */
	state: "idle" | "loading" | "ready" | "lost" | "failed";
	/** WebGL2 contexts lost so far, and new renderers made after a loss. */
	losses: number;
	renewals: number;
	/** Loaded before the kernel booted (gl.eager), not on first use. */
	eager: boolean;
	/** performance.now() when the load started, or null. */
	startedAt: number | null;
	/** How long the load took (the module's fetch and compile, the WebGL2 context, the renderer's start), in ms, or null. */
	loadMs: number | null;
	/** Why it failed, or null. */
	error: string | null;
	/** Once ready: the renderer ("virglrenderer (wasm) on WebGL 2.0 ...") and the WebGL2 implementation (WEBGL_debug_renderer_info). */
	what: string | null;
	webgl: string | null;
}

/** WebGL renderer lifecycle and counters for the Android VM. */
export class GlHost {
	readonly ready: Promise<string>;
	readonly loaded: Promise<string>;
	#loader: GlLoader;
	#gpu: GpuRenderer | undefined;

	constructor(prep: GlPrep, log: (msg: string) => void) {
		this.#loader = prep.loader;
		this.#gpu = prep.gpu;
		this.loaded = prep.loader.loaded.then(describe);
		this.loaded.catch(() => {});
		this.ready = prep.loader.status.state === "failed"
			? Promise.reject(new Error(prep.loader.status.error ?? "no renderer"))
			: prep.opts.eager ? this.load() : Promise.resolve("virglrenderer (wasm), loaded on first use; virtio-gpu 3D");
		this.ready.catch((e) => log(`[host] gl: ${(e as Error).message}`));
	}

	get stats(): GlStats {
		return { gpu: this.#gpu && { ...this.#gpu.stats } };
	}

	get status(): GlRendererStatus {
		return { ...this.#loader.status };
	}

	load(): Promise<string> {
		this.#loader.load().catch(() => {});
		return this.loaded;
	}

	get gpu(): GpuRenderer | undefined {
		return this.#gpu;
	}

	shutdown(): void {
		this.#gpu?.reset();
	}
}

/** The module's JS helpers (gl/wasm/post.js) that GlHost uses. */
interface VirglModule {
	virgl: {
		init(gl: WebGL2RenderingContext): number;
		gpu: VirglGpuApi;
	};
}

/** One module instance and its WebGL2 context for Android virtio-gpu. */
interface GlCore extends GpuRendererCore {
	module: VirglModule;
}

/** The renderer and the WebGL2 implementation, for the log and `loaded`. */
function describe(c: GlCore): string {
	return `virglrenderer (wasm) on ${c.gl.getParameter(c.gl.VERSION)}; ${webglName(c.gl)}`;
}

/**
 * The WebGL2 context's attributes (the probe's; the renderer's add alpha).
 * vrend draws into its own framebuffers; the drawing buffer only takes
 * blits to become ImageBitmaps (transferToImageBitmap, which takes the
 * buffer whatever preserveDrawingBuffer says).
 */
const WEBGL_ATTRS: WebGLContextAttributes = { alpha: false, depth: false, stencil: false, antialias: false, powerPreference: "high-performance" };

/**
 * The renderer's: with alpha, premultiplied, where the module has
 * kw_vgpu_blit (GpuRenderer.image(): a client's translucent ARGB buffer as
 * a translucent ImageBitmap; without alpha in the drawing buffer every
 * image would be opaque). The scanout stays opaque: kw_vgpu_present writes
 * alpha 1 after its blit. A module without blit keeps alpha: false, as
 * its present copies an X format's undefined fourth byte.
 */
function rendererAttrs(module: VirglModule): WebGLContextAttributes {
	return module.virgl.gpu.blit ? { ...WEBGL_ATTRS, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false } : WEBGL_ATTRS;
}

/**
 * Load the module and start its renderer on a WebGL2 context of an
 * OffscreenCanvas (1x1: vrend draws into its own framebuffers; virtio-gpu
 * sizes it to the scanout to present).
 */
async function loadGlCore(url: string, log: (msg: string) => void): Promise<GlCore> {
	if (typeof OffscreenCanvas !== "function") throw new Error("no OffscreenCanvas here, so no WebGL2");
	// A second load (a new renderer after a loss) imports nothing again; the
	// module's factory makes a new instance (its own heap and GL tables),
	// fetching virgl.wasm again (from the HTTP cache, normally).
	const mod = await import(/* @vite-ignore */ url) as { default: (o: object) => Promise<VirglModule> };
	const say = (s: string) => log(`[gl] virgl: ${s}`);
	const Module = await mod.default({ print: say, printErr: say });
	const gl = new OffscreenCanvas(1, 1).getContext("webgl2", rendererAttrs(Module));
	if (!gl) throw new Error("no WebGL2 context (OffscreenCanvas.getContext(\"webgl2\") gave none)");
	// Made while the GPU is away (its process restarting after a crash): the
	// context comes lost, and the browser restores it once the GPU is back.
	if (gl.isContextLost() && !await restored(gl, RESTORE_WAIT_MS))
		throw new Error(`the new WebGL2 context was lost from the start and not restored within ${RESTORE_WAIT_MS / 1000} s`);
	Module.virgl.init(gl);
	return { module: Module, gl, gpu: Module.virgl.gpu };
}

/** How long a context that comes lost may take to be restored (loadGlCore). */
const RESTORE_WAIT_MS = 5000;

/** Whether a lost context is restored within `ms` (asks for it: preventDefault() on its loss). */
function restored(gl: WebGL2RenderingContext, ms: number): Promise<boolean> {
	const canvas = gl.canvas as OffscreenCanvas;
	return new Promise((resolve) => {
		const ac = new AbortController();
		const end = (ok: boolean) => {
			ac.abort();
			clearTimeout(timer);
			resolve(ok);
		};
		const timer = setTimeout(() => end(!gl.isContextLost()), ms);
		canvas.addEventListener("webglcontextlost", (e) => e.preventDefault(), { signal: ac.signal });
		canvas.addEventListener("webglcontextrestored", () => end(true), { signal: ac.signal });
	});
}

/**
 * Whether this thread gives a WebGL2 context: "" if it does, else why not.
 * The context is dropped at once (WEBGL_lose_context): a WebGL context
 * that is merely made costs the GPU process a context, not the renderer.
 */
export function probeWebGl2(): string {
	if (typeof OffscreenCanvas !== "function") return "no WebGL2 on this thread (no OffscreenCanvas)";
	try {
		const gl = new OffscreenCanvas(1, 1).getContext("webgl2", WEBGL_ATTRS);
		if (!gl) return "no WebGL2 context (OffscreenCanvas.getContext(\"webgl2\") gave none: WebGL is off or the GPU is blocklisted)";
		gl.getExtension("WEBGL_lose_context")?.loseContext();
		return "";
	} catch (e) {
		return `no WebGL2 context (${(e as Error)?.message ?? e})`;
	}
}

/**
 * @internal The wasm renderer, loaded on the first load(): the guest's
 * first GL use (a vtest client, virtio-gpu's first capset or 3D command),
 * GlHost.load(), or before boot with `eager`. When the browser drops its
 * WebGL2 context, get() makes a new one (a new module instance on a new
 * WebGL2 context) on the guest's next GL use; the vtest link and virtio-gpu
 * share whichever is current.
 */
export class GlLoader {
	readonly status: GlRendererStatus;
	/** The first renderer (the first load). */
	readonly loaded: Promise<GlCore>;
	#url: string;
	#log: (msg: string) => void;
	#settle!: { resolve: (c: GlCore) => void; reject: (e: Error) => void };
	#started = false;
	/** The current renderer once one is up. */
	#core: GlCore | null = null;
	/** Renderers whose context was lost (webglcontextlost, or isContextLost() seen first). */
	#lost = new WeakSet<GlCore>();
	#renewing: Promise<GlCore> | null = null;
	#renewFailedAt = -Infinity;
	#onLost = new Set<(c: GlCore) => void>();

	/** `failed`: it cannot be had at all (no WebGL2 context when probed), so load() rejects with that. */
	constructor(url: string, log: (msg: string) => void, eager: boolean, failed?: string) {
		this.#url = url;
		this.#log = log;
		this.status = { state: failed ? "failed" : "idle", eager, startedAt: null, loadMs: null, error: failed || null, what: null, webgl: null, losses: 0, renewals: 0 };
		this.loaded = new Promise<GlCore>((resolve, reject) => (this.#settle = { resolve, reject }));
		this.loaded.catch(() => {});
		if (failed) {
			this.#started = true;
			this.#settle.reject(new Error(failed));
		}
	}

	load(): Promise<GlCore> {
		if (this.#started) return this.loaded;
		this.#started = true;
		const st = this.status, t0 = performance.now();
		st.state = "loading";
		st.startedAt = t0;
		if (!st.eager) this.#log("[host] gl: the guest's first GL use: loading the renderer (virgl.mjs, virgl.wasm, a WebGL2 context)");
		loadGlCore(this.#url, this.#log).then((c) => {
			st.loadMs = performance.now() - t0;
			this.#up(c);
			this.#log(`[host] gl: renderer loaded in ${(st.loadMs / 1000).toFixed(2)} s: ${st.what}; ${st.webgl}`);
			this.#settle.resolve(c);
		}, (e: unknown) => {
			st.loadMs = performance.now() - t0;
			st.state = "failed";
			st.error = (e as Error)?.message ?? String(e);
			this.#log(`[host] gl: the renderer did not load: ${st.error}`);
			this.#settle.reject(e instanceof Error ? e : new Error(st.error));
		});
		return this.loaded;
	}

	/**
	 * The renderer to use now: the first load (started if need be), the
	 * current renderer, or, when its context was lost, a new one (one try at
	 * a time; after a failure the next try waits a second). Rejects if there
	 * is none.
	 */
	get(): Promise<GlCore> {
		if (!this.#started) return this.load();
		const c = this.#core;
		if (!c) return this.loaded;
		if (c.gl.isContextLost()) this.#lose(c);
		if (!this.#lost.has(c)) return Promise.resolve(c);
		if (this.#renewing) return this.#renewing;
		if (performance.now() - this.#renewFailedAt < 1000) return Promise.reject(new Error(this.status.error ?? "no renderer"));
		const st = this.status, t0 = performance.now();
		st.state = "loading";
		st.startedAt = t0;
		this.#log("[host] gl: a GL program after the WebGL2 context was lost: making a new renderer (a new module instance on a new WebGL2 context)");
		const p = loadGlCore(this.#url, this.#log).then((n) => {
			st.loadMs = performance.now() - t0;
			st.renewals++;
			this.#up(n);
			this.#log(`[host] gl: a new renderer in ${(st.loadMs / 1000).toFixed(2)} s (${st.renewals} after ${st.losses} losses): ${st.what}; ${st.webgl}`);
			return n;
		}, (e: unknown) => {
			this.#renewFailedAt = performance.now();
			st.state = "lost";
			st.error = (e as Error)?.message ?? String(e);
			this.#log(`[host] gl: no new renderer after the loss: ${st.error}; the guest's next GL use tries again`);
			throw e instanceof Error ? e : new Error(st.error);
		}).finally(() => {
			if (this.#renewing === p) this.#renewing = null;
		});
		this.#renewing = p;
		return p;
	}

	/** Hear when the current renderer's context is lost (with the renderer). */
	onLost(fn: (c: GlCore) => void): void {
		this.#onLost.add(fn);
	}

	/** A renderer is up: the current one; its context's loss and restore are watched. */
	#up(c: GlCore): void {
		const st = this.status;
		this.#core = c;
		st.state = "ready";
		st.error = null;
		st.webgl = webglName(c.gl);
		st.what = `virglrenderer (wasm) on ${c.gl.getParameter(c.gl.VERSION)}`;
		const canvas = c.gl.canvas as OffscreenCanvas;
		const ac = new AbortController();
		canvas.addEventListener("webglcontextlost", (e) => {
			// Ask for the restore: it tells that the GPU is back, and is released then.
			e.preventDefault();
			this.#lose(c);
		}, { signal: ac.signal });
		canvas.addEventListener("webglcontextrestored", () => {
			// An empty context: everything of the module that used it is gone,
			// and a new module instance takes a new context (get()), so let the
			// browser have this one back.
			ac.abort();
			this.#log("[host] gl: the browser restored the lost WebGL2 context: released (a new renderer is made on the guest's next GL use)");
			try {
				c.gl.getExtension("WEBGL_lose_context")?.loseContext();
			} catch {}
		}, { signal: ac.signal });
	}

	#lose(c: GlCore): void {
		if (this.#lost.has(c)) return;
		this.#lost.add(c);
		const st = this.status;
		st.losses++;
		if (c === this.#core) {
			st.state = "lost";
			this.#log("[host] gl: the WebGL2 context was lost (the browser dropped it: memory pressure, a GPU reset, the GPU process ended): " +
				"GL programs that were running fail and must be restarted; the guest's next GL use makes a new renderer");
		}
		for (const fn of this.#onLost) {
			try {
				fn(c);
			} catch {}
		}
	}
}

export interface GlPrep {
	opts: GlOptions;
	loader: GlLoader;
	gpu?: GpuRenderer;
}

/** The WebGL2 implementation's name (WEBGL_debug_renderer_info), for the log. */
function webglName(gl: WebGL2RenderingContext): string {
	const info = gl.getExtension("WEBGL_debug_renderer_info");
	return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}

/**
 * @internal createKernel's `gl` (both modes, on the thread that owns the
 * VM), before the kernel boots: the renderer's loader (started now with
 * `eager`; else only a WebGL2 context is tried, probeWebGl2()) and, with
 * `gpu`, virtio-gpu's renderer side, or undefined with a log line where GL
 * cannot be had. `defaultModule` is the platform's virgl.mjs (web entry
 * only). `restoring`: a snapshot resumes, whose device offered 3D if it
 * was made where this could load; then the probe is skipped, so the device
 * offers 3D again (a failure shows at the guest's next 3D use).
 */
export function prepareGl(opt: GlOption | undefined, gpu: boolean, defaultModule: URL | undefined, log: (msg: string) => void, restoring = false): GlPrep | undefined {
	if (!opt || !gpu) return undefined;
	const opts: GlOptions = opt === true ? {} : opt;
	const module = opts.module ?? defaultModule;
	const why = typeof OffscreenCanvas !== "function" ? "no WebGL2 on this thread (no OffscreenCanvas; Node has none)"
		: !module ? "no renderer module (this entry bundles none; pass gl.module, the URL of virgl.mjs)" : "";
	if (why) {
		if (gpu) log(`[host] gpu: 2D only: ${why}`);
		log(`[host] gl: ${why}`);
		return undefined;
	}
	const eager = !!opts.eager;
	let failed = "";
	if (!eager && !restoring) {
		const t0 = performance.now();
		failed = probeWebGl2();
		const ms = (performance.now() - t0).toFixed(1);
		log(failed ? `[host] gl: ${failed} (probed in ${ms} ms): no renderer` : `[host] gl: WebGL2 is there (probed in ${ms} ms); the renderer loads on the guest's first GL use`);
	}
	const loader = new GlLoader(String(module), log, eager, failed || undefined);
	if (eager) loader.load().catch(() => {});
	if (failed) {
		log(`[host] gpu: 2D only: ${failed}`);
		return { opts, loader };
	}
	const renderer = new GpuRenderer(() => loader.load(), { strictWaits: opts.strictWaits, log, renew: () => loader.get() });
	if (eager) renderer.start();
	return { opts, loader, gpu: renderer };
}

/**
 * @internal createKernel's `gl` once the kernel runs: a GlHost, or
 * undefined where prepareGl() found GL could not be had.
 */
export function startGl(prep: GlPrep | undefined, log: (msg: string) => void): GlHost | undefined {
	if (!prep) return undefined;
	return new GlHost(prep, log);
}
