// node encode.mjs <folder in renders/>  -> renders/<folder>.mp4 (needs ffmpeg on PATH)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = process.argv[2];
if (!name) { console.error('usage: node encode.mjs <render folder>'); process.exit(1); }
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'renders', name);
const r = spawnSync('ffmpeg', ['-y', '-framerate', '25', '-i', path.join(dir, 'frame-%05d.jpg'),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dir + '.mp4'], { stdio: 'inherit' });
if (r.error) console.error('ffmpeg was not found. Install it with: winget install ffmpeg');
