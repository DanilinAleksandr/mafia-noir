/**
 * Импорт и оптимизация иллюстраций карточек в `packages/web/src/assets/cards/`.
 *
 * Использование:
 *   node scripts/import-cards.mjs                  — импортировать всю колоду из карты ниже
 *   node scripts/import-cards.mjs --force          — пересобрать даже существующие файлы
 *   node scripts/import-cards.mjs <id> <путь>      — заменить одну карточку (например `priest C:\...\art.jpg`)
 *
 * Для каждой карточки создаётся `<id>.webp` (600×900), а для ролей (всё кроме `back`) — ещё и
 * вырезанный силуэт `<id>.cut.webp` для раздельного блика/контура персонажа на голограмме.
 *
 * Для вырезания фона нужен `@imgly/background-removal-node` (путь к папке с node_modules можно
 * передать через `BG_TOOLS_DIR` или аргумент `--bg-tools <dir>`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'packages/web/src/assets/cards');
const WIDTH = 600;
const HEIGHT = 900;
const WEBP_QUALITY = 0.86;

/** Исходная колода: роль (или `back`) → путь к исходному изображению. */
const DEFAULT_SOURCES = {
  commissioner: 'd:\\Mafia_cards\\Gemini_Generated_Image_8su9b58su9b58su9.jfif',
  detective: 'd:\\Mafia_cards\\Gemini_Generated_Image_a8txvya8txvya8tx.jfif',
  patrol: 'd:\\Mafia_cards\\Gemini_Generated_Image_234zp7234zp7234z.jfif',
  journalist: 'd:\\Mafia_cards\\Gemini_Generated_Image_s4gmo3s4gmo3s4gm.jfif',
  hobo: 'd:\\Mafia_cards\\Gemini_Generated_Image_ieokcuieokcuieok.jfif',
  doctor: 'd:\\Mafia_cards\\Gemini_Generated_Image_ajw4b3ajw4b3ajw4.jfif',
  bodyguard: 'd:\\Mafia_cards\\Gemini_Generated_Image_9arnqv9arnqv9arn.jfif',
  priest: 'd:\\Mafia_cards\\Gemini_Generated_Image_rhnluzrhnluzrhnl.jfif',
  hero: 'd:\\Mafia_cards\\Gemini_Generated_Image_nqjbv2nqjbv2nqjb.jfif',
  witch: 'd:\\Mafia_cards\\Gemini_Generated_Image_46tr5u46tr5u46tr.jfif',
  hunter: 'd:\\Mafia_cards\\Gemini_Generated_Image_9w15le9w15le9w15.jfif',
  mayor: 'd:\\Mafia_cards\\Gemini_Generated_Image_2jvxl82jvxl82jvx.jfif',
  judge: 'd:\\Mafia_cards\\Gemini_Generated_Image_rnnhj3rnnhj3rnnh.jfif',
  cupid: 'd:\\Mafia_cards\\Gemini_Generated_Image_7cp0g37cp0g37cp0.jfif',
  civilian: 'd:\\Mafia_cards\\Gemini_Generated_Image_alq2ssalq2ssalq2.jfif',
  mafia: 'd:\\Mafia_cards\\Gemini_Generated_Image_su8bz6su8bz6su8b.jfif',
  don: 'd:\\Mafia_cards\\Gemini_Generated_Image_lotiprlotiprloti.jfif',
  lawyer: 'd:\\Mafia_cards\\Gemini_Generated_Image_8nkhc68nkhc68nkh.jfif',
  blackmailer: 'd:\\Mafia_cards\\Gemini_Generated_Image_uu1shkuu1shkuu1s.jfif',
  consigliere: 'd:\\Mafia_cards\\Gemini_Generated_Image_4xe8ru4xe8ru4xe8.jfif',
  maniac:
    'C:\\Users\\Александр\\.gemini\\antigravity\\brain\\b05d91f8-f9a4-4b1a-b057-a5d91361f340\\.user_uploaded\\media_1797454547936_85893c35.jpg',
  mistress: 'd:\\Mafia_cards\\Gemini_Generated_Image_z4qedaz4qedaz4qe.jfif',
  jester: 'd:\\Mafia_cards\\Gemini_Generated_Image_pe1jtqpe1jtqpe1j.jfif',
  survivor: 'd:\\Mafia_cards\\Gemini_Generated_Image_vk3pc2vk3pc2vk3p.jfif',
  bomber: 'd:\\Mafia_cards\\Gemini_Generated_Image_gd40tmgd40tmgd40.jfif',
  magician:
    'C:\\Users\\Александр\\.gemini\\antigravity\\brain\\b05d91f8-f9a4-4b1a-b057-a5d91361f340\\.user_uploaded\\media_1797527889776_1ab4f86e.jpg',
  sniper:
    'C:\\Users\\Александр\\.gemini\\antigravity\\brain\\b05d91f8-f9a4-4b1a-b057-a5d91361f340\\.user_uploaded\\media_1797527524772_970ac46b.jpg',
  poisoner:
    'C:\\Users\\Александр\\.gemini\\antigravity\\brain\\b05d91f8-f9a4-4b1a-b057-a5d91361f340\\.user_uploaded\\media_1797527524757_c6f10ff6.jpg',
  arsonist:
    'C:\\Users\\Александр\\.gemini\\antigravity\\brain\\b05d91f8-f9a4-4b1a-b057-a5d91361f340\\.user_uploaded\\media_1797527524751_03a6edb2.jpg',
  back: 'd:\\Mafia_cards\\Gemini_Generated_Image_f34c3ef34c3ef34c.jfif',
};

function parseCli(argv) {
  let force = false;
  let phase = null;
  let bgTools = process.env.BG_TOOLS_DIR || '';
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') force = true;
    else if (arg === '--phase') phase = argv[++i] ?? null;
    else if (arg === '--bg-tools') bgTools = argv[++i] ?? '';
    else positional.push(arg);
  }
  return { force, phase, bgTools, positional };
}

function mimeFor(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

async function resizeAll(entries, force) {
  mkdirSync(OUT_DIR, { recursive: true });
  const todo = entries.filter(([id]) => force || !existsSync(join(OUT_DIR, `${id}.webp`)));
  if (todo.length === 0) {
    console.log('Все базовые <id>.webp уже на месте.');
    return;
  }

  const req = createRequire(join(ROOT, 'packages/web/package.json'));
  const { chromium } = req('playwright');
  const channel = process.env.PW_CHANNEL ?? 'chrome';
  const browser = await chromium.launch({ channel });
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    for (const [id, srcPath] of todo) {
      if (!existsSync(srcPath)) throw new Error(`Файл не найден: ${srcPath}`);
      const b64 = readFileSync(srcPath).toString('base64');
      const dataUrl = `data:${mimeFor(srcPath)};base64,${b64}`;
      const webpDataUrl = await page.evaluate(
        async ({ url, w, h, q }) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          const dx = (w - dw) / 2;
          const dy = (h - dh) / 2;
          ctx.drawImage(img, dx, dy, dw, dh);
          return canvas.toDataURL('image/webp', q);
        },
        { url: dataUrl, w: WIDTH, h: HEIGHT, q: WEBP_QUALITY },
      );
      const outBuf = Buffer.from(webpDataUrl.split(',')[1], 'base64');
      const outPath = join(OUT_DIR, `${id}.webp`);
      writeFileSync(outPath, outBuf);
      console.log(`  [webp] ${id}.webp (${Math.round(outBuf.length / 1024)} КБ)`);
    }
  } finally {
    await browser.close();
  }
}

async function resolveRemoveBackground(bgTools) {
  const candidates = [];
  if (bgTools) candidates.push(join(bgTools, 'package.json'));
  candidates.push(join(ROOT, 'package.json'));
  for (const pkgPath of candidates) {
    if (!existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      const resolved = req.resolve('@imgly/background-removal-node');
      const mod = await import(pathToFileURL(resolved).href);
      if (typeof mod.removeBackground === 'function') {
        const publicPath = pathToFileURL(join(dirname(resolved), '/')).href;
        return { removeBackground: mod.removeBackground, publicPath };
      }
    } catch {
      // пробуем следующий путь
    }
  }
  return null;
}

async function cutoutAll(entries, force, bgTools) {
  const roles = entries.filter(([id]) => id !== 'back');
  const todo = roles.filter(([id]) => force || !existsSync(join(OUT_DIR, `${id}.cut.webp`)));
  if (todo.length === 0) {
    console.log('Все вырезы <id>.cut.webp уже на месте.');
    return;
  }

  const found = await resolveRemoveBackground(bgTools);
  if (!found) {
    throw new Error(
      'Не найден @imgly/background-removal-node. Передайте --bg-tools <папка> или переменную BG_TOOLS_DIR.',
    );
  }
  const { removeBackground, publicPath } = found;

  for (const [id] of todo) {
    const basePath = join(OUT_DIR, `${id}.webp`);
    const outPath = join(OUT_DIR, `${id}.cut.webp`);
    const blob = await removeBackground(pathToFileURL(basePath).href, {
      publicPath,
      model: 'medium',
      output: { format: 'image/webp', quality: WEBP_QUALITY },
    });
    const outBuf = Buffer.from(await blob.arrayBuffer());
    writeFileSync(outPath, outBuf);
    console.log(`  [cutout] ${id}.cut.webp (${Math.round(outBuf.length / 1024)} КБ)`);
  }
}

async function main() {
  const { force, phase, bgTools, positional } = parseCli(process.argv.slice(2));
  let entries;
  if (positional.length === 2) {
    const [id, src] = positional;
    entries = [[id, resolve(src)]];
  } else if (positional.length === 0) {
    entries = Object.entries(DEFAULT_SOURCES);
  } else {
    throw new Error('Использование: node scripts/import-cards.mjs [--force] [<id> <путь>]');
  }

  if (phase === 'resize') {
    await resizeAll(entries, force);
    return;
  }
  if (phase === 'cutout') {
    await cutoutAll(entries, force, bgTools);
    return;
  }

  // Запускаем две фазы отдельными процессами, чтобы sharp внутри @imgly не конфликтовал ни с чем.
  const baseArgs = [fileURLToPath(import.meta.url)];
  if (force) baseArgs.push('--force');
  if (bgTools) baseArgs.push('--bg-tools', bgTools);
  if (positional.length === 2) baseArgs.push(...positional);

  console.log(`Фаза 1/2: конвертация в ${WIDTH}×${HEIGHT} WebP...`);
  execFileSync(process.execPath, [...baseArgs, '--phase', 'resize'], { stdio: 'inherit' });
  console.log('Фаза 2/2: вырезание силуэтов персонажей...');
  execFileSync(process.execPath, [...baseArgs, '--phase', 'cutout'], { stdio: 'inherit' });
  console.log('Готово.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
