// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
/** Verify the guest driver, independently of whether the browser uses a physical GPU. */
export function verifyAndroidGraphics(output: string) {
	const egl = output.match(/^UNDROID_EGL=(.*)$/m)?.[1]?.trim();
	const gralloc = output.match(/^UNDROID_GRALLOC=(.*)$/m)?.[1]?.trim();
	const gles = output.split('\n').find(line => /^\s*GLES:/.test(line))?.trim();
	if (egl !== 'mesa' || (gralloc !== 'gbm' && gralloc !== 'minigbm_gbm_mesa')) {
		throw new Error(`Android GPU configuration is not Mesa/GBM: EGL=${egl ?? 'missing'}, gralloc=${gralloc ?? 'missing'}`);
	}
	if (!gles || !/\bvirgl\b/i.test(gles)) {
		throw new Error(`Android compositor did not select virgl: ${gles ?? 'GLES renderer unavailable'}`);
	}
	return { egl, gralloc, compositor: gles };
}

export async function inspectAndroidGraphics(exec: (command: string) => Promise<string>, android: string) {
	const output = await exec(`echo "UNDROID_EGL=$(${android}getprop ro.hardware.egl)"
echo "UNDROID_GRALLOC=$(${android}getprop ro.hardware.gralloc)"
${android}dumpsys -t 15 SurfaceFlinger`);
	return verifyAndroidGraphics(output);
}
