// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export type BootPhase = 0 | 1 | 2 | 3 | 4 | 5;
export type BootRoute = 'cold' | 'packaged' | 'local' | 'webgl' | 'webgl-local';
type Durations = [number, number, number, number, number, number];
type Sample = { key: string; durations: Durations };
type TimingStorage = Pick<Storage, 'getItem' | 'setItem'>;
const storageKey = 'android-boot-benchmarks-v1';
// Rough seconds from native/headless runs, not a prediction of browser speed.
const baselines: Record<BootRoute, Durations> = {
	cold: [1, 12, 30, 540, 60, 90], packaged: [1, 38, 3, 5, 5, 0],
	local: [1, 50, 4, 8, 8, 0], webgl: [1, 12, 90, 540, 60, 0],
	'webgl-local': [1, 50, 4, 540, 60, 0],
};
function durations(value: unknown): value is Durations {
	return Array.isArray(value) && value.length === 6 && value.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 7200);
}
function read(storage?: TimingStorage): Sample[] {
	try {
		const raw = storage?.getItem(storageKey);
		if (!raw || raw.length > 40000) return [];
		const data: unknown = JSON.parse(raw);
		if (!Array.isArray(data) || data.length > 24) return [];
		return data.flatMap((row: unknown) => {
			if (!row || typeof row !== 'object' || !('key' in row) || typeof row.key !== 'string' || row.key.length > 2000 || !('durations' in row) || !durations(row.durations)) return [];
			return [{ key: row.key, durations: row.durations }];
		});
	} catch { return []; }
}
export function etaTime(seconds: number): string {
	if (seconds < 60) return `${Math.max(5, Math.ceil(seconds / 5) * 5)} sec`;
	return `${Math.ceil(seconds / 30) / 2} min`;
}
export class BootEta {
	private samples: Sample[];
	private key = '';
	private expected: Durations = [...baselines.cold];
	private measured = false;
	private saving = false;
	private elapsed: Durations = [0, 0, 0, 0, 0, 0];
	private transfers: Durations = [0, 0, 0, 0, 0, 0];
	private phase: BootPhase = 0;
	private entered: number;
	private eligible = true;
	private readyForInput = false;
	private finished = false;
	private cancelled = false;
	private pausedAt: number | undefined;
	private hiddenMs = 0;
	private download: { loaded: number; total: number; started: number; first: number } | undefined;
	private storage: TimingStorage | undefined;
	private now: () => number;
	constructor(storage?: TimingStorage, now: () => number = () => performance.now()) {
		this.storage = storage; this.now = now;
		this.samples = read(storage); this.entered = this.clock();
	}
	private clock(): number { return (this.pausedAt ?? this.now()) - this.hiddenMs; }
	configure(identity: string, route: BootRoute, compile: boolean, saving: boolean): void {
		this.saving = saving;
		this.key = JSON.stringify([identity, route, compile, saving]);
		const recent = this.samples.filter(s => s.key === this.key).slice(-3);
		const sample = recent.at(-1);
		this.measured = !!sample;
		this.expected = sample ? [...sample.durations] : [...baselines[route]];
		if (sample) for (const phase of [0, 1, 2, 3, 4, 5] as const) this.expected[phase] = recent.map(s => s.durations[phase]).sort((a, b) => a - b)[Math.floor(recent.length / 2)] ?? sample.durations[phase];
		if (!sample) { if (compile) this.expected[4] += 1200; if (!saving) this.expected[5] = 0; }
	}
	enter(phase: BootPhase): void {
		if (phase === this.phase) return;
		if (phase < this.phase) this.invalidate();
		this.endTransfer();
		this.elapsed[this.phase] += Math.max(0, (this.clock() - this.entered) / 1000);
		this.phase = phase; this.entered = this.clock(); this.download = undefined;
	}
	transfer(loaded: number, total: number): void {
		if (!Number.isFinite(loaded) || !Number.isFinite(total) || loaded < 0 || total <= 0 || loaded > total) return;
		if (!this.download || this.download.total !== total || loaded < this.download.loaded) { this.endTransfer(); this.download = { loaded, total, first: loaded, started: this.clock() }; }
		else this.download.loaded = loaded;
	}
	endTransfer(): void { if (this.download) this.transfers[this.phase] += Math.max(0, (this.clock() - this.download.started) / 1000); this.download = undefined; }
	hidden(value: boolean): void {
		if (value && this.pausedAt === undefined) {
			const transfer = this.download; this.endTransfer();
			this.pausedAt = this.now(); this.invalidate();
			if (transfer) this.download = { ...transfer, first: transfer.loaded, started: this.clock() };
		}
		if (!value && this.pausedAt !== undefined) {
			this.hiddenMs += this.now() - this.pausedAt; this.pausedAt = undefined;
			if (this.download) this.download = { ...this.download, first: this.download.loaded, started: this.clock() };
		}
	}
	invalidate(): void { this.eligible = false; }
	ready(): void { this.readyForInput = true; }
	cancel(): void { this.cancelled = true; this.invalidate(); }
	complete(): void {
		if (this.finished || this.cancelled) return;
		this.endTransfer();
		this.elapsed[this.phase] += Math.max(0, (this.clock() - this.entered) / 1000);
		this.finished = true; this.ready();
		if (!this.eligible || !this.key || this.phase !== 5 || this.pausedAt !== undefined) return;
		const fixed: Durations = [...this.elapsed];
		for (const phase of [0, 1, 2, 3, 4, 5] as const) fixed[phase] = Math.max(0, fixed[phase] - this.transfers[phase]);
		if (!this.saving) fixed[5] = 0;
		this.samples = [...this.samples, { key: this.key, durations: fixed }].slice(-24);
		try { this.storage?.setItem(storageKey, JSON.stringify(this.samples)); } catch { /* Startup works without storage. */ }
	}
	view() {
		const age = Math.max(0, (this.clock() - this.entered) / 1000);
		const phaseExpected = this.expected[this.phase];
		const download = this.download;
		const fixedAge = Math.max(0, age - this.transfers[this.phase] - (download ? (this.clock() - download.started) / 1000 : 0));
		let current = Math.max(0, phaseExpected - fixedAge);
		let measuringTransfer = false;
		let transferSeconds = 0;
		if (download && download.loaded < download.total) {
			const seconds = (this.clock() - download.started) / 1000;
			const bytes = download.loaded - download.first;
			if (seconds >= 1 && bytes > 0) {
				// Add the non-transfer work still expected in this phase, such as unpacking.
				transferSeconds = (download.total - download.loaded) / (bytes / seconds);
				current += transferSeconds;
			} else measuringTransfer = true;
		}
		const overrun = !this.finished && !this.cancelled && fixedAge >= phaseExpected * (this.measured ? 1.3 : 1.65) && phaseExpected > 0 && !download;
		const source = this.measured ? 'Based on this device’s previous startup' : 'Approximate · learning this device on the first successful startup';
		const range = (seconds: number, spent = 0, transfer = 0) => {
			const low = etaTime(Math.max(0, seconds * (this.measured ? 0.8 : 0.65) - spent) + transfer);
			const high = etaTime(Math.max(0, seconds * (this.measured ? 1.3 : 1.65) - spent) + transfer);
			return low === high ? low : `${low}–${high}`;
		};
		const future = this.expected.slice(this.phase + 1).reduce((a, b) => a + b, 0);
		const remaining = current + future;
		const message = this.cancelled ? 'Startup stopped.' : this.finished ? 'Android ready.'
			: this.pausedAt !== undefined ? 'ETA paused. Keep this tab visible to continue startup.'
			: !this.key ? 'Estimating startup time…'
			: measuringTransfer ? 'Measuring download speed… ETA updates as data arrives.'
			: `${this.readyForInput ? 'Android ready' : overrun ? 'Startup is taking longer than estimated' : `About ${range(phaseExpected + future, fixedAge, transferSeconds)} until startup finishes`}. ${overrun ? 'Current step is still running' : `Current step: about ${range(phaseExpected, fixedAge, transferSeconds)} remaining`}. ${source}.`;
		return { message, phase: this.phase, finished: this.finished, cancelled: this.cancelled, measured: this.measured, overrun,
			phases: this.expected.map((seconds, index) => index < this.phase || this.finished ? 'Done' : this.cancelled ? (index === this.phase ? 'Stopped' : 'Not started') : !this.key ? 'Estimating' : index === this.phase && overrun ? 'Taking longer' : index === this.phase && measuringTransfer ? 'Measuring transfer' : seconds === 0 ? 'Not needed' : `~${range(seconds, index === this.phase ? fixedAge : 0, index === this.phase ? transferSeconds : 0)}`),
			remainingSeconds: this.finished || this.cancelled ? 0 : remaining, currentSeconds: this.finished || this.cancelled ? 0 : current };
	}
}
