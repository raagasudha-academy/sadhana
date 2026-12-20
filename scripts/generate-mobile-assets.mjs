import { readFile, writeFile } from 'node:fs/promises';
import { globSync } from 'node:fs';
import sharp from 'sharp';

const logo = await readFile('app/public/branding/sadhana.webp');
const background = '#f3f5fa';
async function artwork(width, height, fraction, transparent = false) {
  const size = Math.round(Math.min(width, height) * fraction);
  const mark = await sharp(logo).resize(size, size).png().toBuffer();
  return sharp({
    create: { width, height, channels: 4, background: transparent ? '#00000000' : background },
  })
    .composite([{ input: mark, gravity: 'centre' }])
    .png()
    .toBuffer();
}

await sharp(await artwork(1024, 1024, 0.82))
  .removeAlpha()
  .png()
  .toFile('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');

for (const path of globSync('android/app/src/main/res/mipmap-*/*.png')) {
  const { width, height } = await sharp(path).metadata();
  const foreground = path.includes('foreground');
  let data = await artwork(width, height, foreground ? 0.62 : 0.78, foreground);
  if (path.includes('round')) {
    const mask = Buffer.from(
      `<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${width / 2}" fill="white"/></svg>`,
    );
    data = await sharp(data)
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
  }
  await writeFile(path, data);
}

const splash = await artwork(2732, 2732, 0.28);
for (const path of globSync('ios/App/App/Assets.xcassets/Splash.imageset/*.png')) {
  await writeFile(path, splash);
}
for (const path of globSync('android/app/src/main/res/**/splash.png')) {
  const { width, height } = await sharp(path).metadata();
  await writeFile(path, await artwork(width, height, 0.42));
}
