// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { watchChromium } from '../scripts/android-browser-health.ts';

test('a crashed Chromium target fails the harness while its parent stays alive', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'undroid-browser-health-'));
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0,
        fetch(request, server) { if (server.upgrade(request)) return; return new Response('Expected WebSocket', { status: 400 }); },
        websocket: { message(socket, message) {
            const command = JSON.parse(String(message));
            assert.equal(command.method, 'Target.setDiscoverTargets');
            socket.send(JSON.stringify({ method: 'Target.targetCrashed', params: { targetId: 'page', status: 'oom', errorCode: -5 } }));
        } },
    });
    let health;
    let timer;
    try {
        await writeFile(join(directory, 'DevToolsActivePort'), `${server.port}\n/devtools/browser/test\n`);
        health = watchChromium(directory, directory);
        await assert.rejects(Promise.race([health.failed, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Crash event was lost')), 3000);
        })]), /Chromium target crashed:.*"status":"oom"/);
        await health.stop();
        assert.match(await readFile(join(directory, 'browser-events.log'), 'utf8'), /Target.targetCrashed/);
        const resources = await readFile(join(directory, 'browser-resources.log'), 'utf8');
        if (process.platform === 'linux') assert.match(resources, /PID/);
    } finally { clearTimeout(timer); if (health) await health.stop(); await server.stop(true); await rm(directory, { recursive: true, force: true }); }
});
