// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
/** Keep startup pixel inspection off the live presentation canvas. Repeated
 * getImageData on that canvas can make Chromium switch it to CPU backing. */
export function createDisplayReadiness() {
	const scratch = document.createElement('canvas');
	const context = scratch.getContext('2d', { willReadFrequently: true });
	return (container: HTMLElement): number => {
		if (!context) return 0;
		let maximum = 0;
		for (const canvas of container.querySelectorAll('canvas')) {
			if (canvas.width < 100 || canvas.height < 100 || getComputedStyle(canvas).display === 'none') continue;
			if (scratch.width !== canvas.width) scratch.width = canvas.width;
			if (scratch.height !== canvas.height) scratch.height = canvas.height;
			context.clearRect(0, 0, scratch.width, scratch.height);
			context.drawImage(canvas, 0, 0);
			const pixels = context.getImageData(0, 0, scratch.width, scratch.height).data;
			let count = 0;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i]! > 16 || pixels[i + 1]! > 16 || pixels[i + 2]! > 16) count++;
			}
			if (count >= 5000) return count;
			maximum = Math.max(maximum, count);
		}
		return maximum;
	};
}
