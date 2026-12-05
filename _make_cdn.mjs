import fs from 'node:fs';
const s = fs.readFileSync('index.html', 'utf8');
const old = '{ "imports": { "three": "./vendor/three.module.js" } }';
const next = '{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js" } }';
if (!s.includes(old)) throw new Error('importmap not found');
fs.writeFileSync('index.cdn.html', s.replace(old, next));
console.log('CDN index ready, chars', s.length);
