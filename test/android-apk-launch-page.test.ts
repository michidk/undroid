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
	['?apk=', 'error'],
	['?apk=file%3A%2F%2F%2Ftmp%2Fdemo.apk', 'error'],
	['?apk=https%3A%2F%2Fexample.com%2Fdemo.apk&net=off', 'error'],
	['?apk=https%3A%2F%2Fexample.com%2Fdemo.apk&net=invalid', 'error'],
] as const) {
	test(`APK page startup ${search || '(normal setup)'}`, { timeout: 10000 }, async () => {
		const { stdout } = await promisify(execFile)('bun', [fileURLToPath(new URL('./fixtures/apk-link-page.mjs', import.meta.url)), search, expected], { timeout: 9000 });
		assert.match(stdout, /APK_PAGE_VERIFIED/);
	});
}
