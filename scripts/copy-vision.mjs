import { cp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve('node_modules/@mediapipe/tasks-vision/wasm');
const target = resolve('public/vision');
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true, force: true });
