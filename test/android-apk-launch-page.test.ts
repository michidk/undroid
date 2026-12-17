// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

for (const [search, expected] of [
	['', 'setup'],
	['?apk=https%3A%2F%2Fexample.com%2Fdemo.apk', 'start'],
	['?apk=https://f-droid.org/repo/org.fossify.math_10.apk&net=off', 'start-bundled'],
	['?apk=', 'error'],
	['?apk=file%3A%2F%2F%2Ftmp%2Fdemo.apk', 'error'],
	['?apk=https%3A%2F%2Fexample.com%2Fdemo.apk&net=off', 'start-offline'],
	['?apk=https%3A%2F%2Fexample.com%2Fdemo.apk&net=invalid', 'error'],
	['', 'config-share'],
	['', 'configured-start'],
	['', 'home-start'],
] as const) {
	test(`APK page ${expected}: ${search || '(setup controls)'}`, { timeout: 10000 }, async () => {
		const { stdout } = await promisify(execFile)('bun', [fileURLToPath(new URL('./fixtures/apk-link-page.mjs', import.meta.url)), search, expected], { timeout: 9000 });
		assert.match(stdout, /APK_PAGE_VERIFIED/);
	});
}
