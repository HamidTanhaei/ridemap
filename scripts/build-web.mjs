// Copy the static site into www/ (Capacitor's webDir).
import { cpSync, rmSync, mkdirSync } from 'node:fs';
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of ['index.html', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'biker.png', 'badges', 'mascot', 'fonts', 'js', 'vendor'])
  cpSync(f, `www/${f}`, { recursive: true });
console.log('www/ ready');
