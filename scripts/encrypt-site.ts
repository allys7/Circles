// Replaces the built dist/ page with a password gate.
//
// The app's JavaScript and CSS are encrypted with AES-GCM using a key derived
// from SITE_PASSWORD (PBKDF2-SHA256), embedded in dist/index.html, and the
// readable asset files are deleted. Without the password, nothing in dist/
// reveals the events. Run after `pnpm build`:
//
//   SITE_PASSWORD='...' node scripts/encrypt-site.ts
import { readFile, rm, writeFile } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ITERATIONS = 600_000;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

const password = process.env.SITE_PASSWORD ?? '';
if (password.length < 8) {
  console.error('SITE_PASSWORD must be set and at least 8 characters long.');
  process.exit(1);
}

const html = await readFile(`${dist}index.html`, 'utf8');
const scriptMatch = html.match(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>\s*/);
const styleMatches = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>\s*/g)];
if (!scriptMatch) throw new Error('Could not find the app script in dist/index.html.');

const assetPaths = [scriptMatch[1], ...styleMatches.map((match) => match[1])];
const js = await readFile(`${dist}${scriptMatch[1]}`, 'utf8');
const css = (await Promise.all(styleMatches.map((match) => readFile(`${dist}${match[1]}`, 'utf8')))).join('\n');

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey(
  { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
  baseKey,
  { name: 'AES-GCM', length: 256 },
  false,
  ['encrypt'],
);
const plaintext = new TextEncoder().encode(JSON.stringify({ js, css }));
const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const payload = JSON.stringify({ salt: b64(salt), iv: b64(iv), data: b64(ciphertext), iterations: ITERATIONS });

// Keep the original <head> metadata (title, icon, sharing tags), drop the
// readable assets, and ask search engines not to index the page.
let head = html.replace(scriptMatch[0], '');
for (const match of styleMatches) head = head.replace(match[0], '');
head = head.replace(
  '<meta charset="UTF-8" />',
  '<meta charset="UTF-8" />\n    <meta name="robots" content="noindex, nofollow, noarchive" />',
);

const gate = `
    <style>
      body { margin: 0; }
      .gate { min-height: 100vh; display: grid; place-items: center; padding: 16px; box-sizing: border-box;
        background: #f8f7f3; color: #2e3a34; font-family: 'Segoe UI', Arial, sans-serif; }
      .gate form { width: 100%; max-width: 320px; display: grid; gap: 12px; text-align: center; }
      .gate h1 { font-family: Georgia, 'Times New Roman', serif; font-weight: 400; font-size: 2rem; margin: 0 0 8px; }
      .gate input[type=password] { font: inherit; padding: 10px 12px; border: 1px solid #dedfd5; border-radius: 8px; background: #fff; color: inherit; }
      .gate input:focus-visible, .gate button:focus-visible { outline: 2px solid #57745f; outline-offset: 2px; }
      .gate button { font: inherit; padding: 10px 12px; border: 0; border-radius: 8px; background: #57745f; color: #fff; cursor: pointer; }
      .gate button:disabled { opacity: 0.6; cursor: wait; }
      .gate label.remember { color: #62695f; font-size: 0.9rem; display: flex; gap: 6px; justify-content: center; align-items: center; }
      .gate .error { color: #a3423a; min-height: 1.2em; margin: 0; font-size: 0.9rem; }
    </style>
    <div class="gate" id="gate">
      <form id="gate-form">
        <h1>Circles</h1>
        <label for="gate-password" class="visually-hidden" style="position:absolute;left:-9999px">Password</label>
        <input id="gate-password" type="password" placeholder="Password" autocomplete="current-password" required autofocus />
        <button type="submit" id="gate-button">Open</button>
        <label class="remember"><input type="checkbox" id="gate-remember" checked /> Remember on this device</label>
        <p class="error" id="gate-error" role="alert"></p>
      </form>
    </div>
    <script type="application/json" id="gate-payload">${payload}</script>
    <script>
      (() => {
        const STORE = 'circles-gate-key';
        const DAYS = 30;
        const payload = JSON.parse(document.getElementById('gate-payload').textContent);
        const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const toB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));

        async function open(rawKey) {
          const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
          const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(payload.iv) }, key, bytes(payload.data));
          const { js, css } = JSON.parse(new TextDecoder().decode(plain));
          document.getElementById('gate').remove();
          const style = document.createElement('style');
          style.textContent = css;
          document.head.appendChild(style);
          const root = document.createElement('div');
          root.id = 'root';
          document.body.prepend(root);
          await import(URL.createObjectURL(new Blob([js], { type: 'text/javascript' })));
        }

        async function derive(password) {
          const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
          return crypto.subtle.deriveBits(
            { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(payload.salt), iterations: payload.iterations }, base, 256);
        }

        try {
          const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
          if (saved && saved.salt === payload.salt && saved.expires > Date.now()) {
            open(bytes(saved.key)).catch(() => localStorage.removeItem(STORE));
          }
        } catch {}

        const form = document.getElementById('gate-form');
        const button = document.getElementById('gate-button');
        const error = document.getElementById('gate-error');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          button.disabled = true;
          error.textContent = '';
          try {
            const remember = document.getElementById('gate-remember').checked;
            const rawKey = await derive(document.getElementById('gate-password').value);
            await open(rawKey);
            if (remember) {
              try {
                localStorage.setItem(STORE, JSON.stringify({ salt: payload.salt, key: toB64(rawKey), expires: Date.now() + DAYS * 864e5 }));
              } catch {}
            }
          } catch {
            error.textContent = 'That password didn\\u2019t work.';
            button.disabled = false;
          }
        });
      })();
    </script>`;

const output = head
  .replace(/<div id="root"><\/div>\s*/, '')
  .replace('<body>', `<body>${gate}`);
if (output.includes(js.slice(0, 200))) throw new Error('Readable app code leaked into the gate page.');

await writeFile(`${dist}index.html`, output);
await Promise.all(assetPaths.map((path) => rm(`${dist}${path}`)));
await rm(`${dist}assets`, { recursive: true, force: true });
console.log(`Encrypted ${assetPaths.join(', ')} into dist/index.html behind the password gate.`);
