/**
 * Актуальные скриншоты основных экранов в размере телефона (Pixel 7) → docs/screens/.
 * Партия идёт по сценарию: состав задан вручную, у всех включён reduceMotion, чтобы видео-переходы
 * не перекрывали кадры. В кадр попадают главная, лобби, QR-вход, настройки, роли, ночь (мирный,
 * комиссар, жёлтый/зелёный выбор мафии), блокнот (метки и чат), утро, обсуждение, голосование,
 * приговор и финал.
 *
 *   npm run screens        (из корня; серверы поднимутся сами)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { ROOT, type Player, createRoom, joinByLink, newPlayer, takeRole } from './helpers';

const OUT = join(ROOT, 'docs', 'screens');
mkdirSync(OUT, { recursive: true });

test.use({ actionTimeout: 15_000 });

async function shot(page: Page, name: string, options: { top?: boolean } = {}): Promise<void> {
  if (options.top) await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(OUT, `${name}.png`), scale: 'css' });
  console.log('shot:', name);
}

async function prepPrefs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      'mafia.prefs',
      JSON.stringify({
        reduceMotion: true,
        sound: false,
        pickupAnim: false,
        putdownAnim: false,
        quickPeek: true,
      }),
    );
  });
}

async function pickNightAbility(page: Page, target: string, button: RegExp): Promise<void> {
  const panel = page.getByTestId('night-move');
  await panel.getByRole('option', { name: target, exact: true }).click();
  await panel.getByRole('button', { name: button }).click();
  await expect(page.getByTestId('move-done')).toBeVisible();
}

async function ready(page: Page): Promise<void> {
  const btn = page.getByTestId('report-ready');
  await expect(btn).toBeVisible();
  await btn.click();
}

test('актуальные скриншоты экранов', async ({ browser }) => {
  test.setTimeout(300_000);
  const names = ['Аня', 'Борис', 'Вера', 'Гоша', 'Даша', 'Егор'];
  const players: Player[] = [];
  for (const name of names) {
    const p = await newPlayer(browser, name);
    await prepPrefs(p.page);
    players.push(p);
  }
  const host = players[0]!;

  // главная, создание, лобби и QR
  await host.page.goto('/');
  await shot(host.page, '01-home');
  console.log('step: createRoom');
  const code = await createRoom(host.page, 'Аня', 'тайна');
  console.log('step: joinByLink', code);
  for (const p of players.slice(1)) await joinByLink(p.page, code, p.name, 'тайна');

  // настройки: открытый режим + ручной состав из 6 ролей
  console.log('step: settings');
  await host.page.getByRole('button', { name: 'Настройки игры' }).click();
  await host.page.getByRole('radio', { name: /^Открытый состав/ }).click();
  await shot(host.page, '05-settings');
  await host.page.getByRole('switch', { name: 'Задать состав вручную' }).click();
  const manual = async (role: string, n: number) => {
    for (let i = 0; i < n; i++) await host.page.getByRole('button', { name: `Ручной состав: ${role}: больше` }).click();
  };
  // по умолчанию для 6 игроков: Комиссар, Доктор, Мафия, 3 Мирных → -2 Мирных, +Дон, +Охотник
  await host.page.getByRole('button', { name: 'Ручной состав: Мирный житель: меньше' }).click();
  await host.page.getByRole('button', { name: 'Ручной состав: Мирный житель: меньше' }).click();
  await manual('Дон', 1);
  await manual('Охотник', 1);
  await host.page.getByRole('button', { name: 'Готово' }).click();
  await expect(host.page.getByTestId('start-issues')).toHaveCount(0);

  await shot(host.page, '04-lobby-host', { top: true });
  await host.page.getByTestId('open-qr').click();
  await expect(host.page.getByTestId('qr-code')).toBeVisible();
  await shot(host.page, '04c-lobby-qr');
  await host.page.keyboard.press('Escape');
  await expect(host.page.getByTestId('qr-code')).toBeHidden();

  // старт партии и раздача ролей
  console.log('step: start');
  await host.page.getByRole('button', { name: 'Начать игру' }).click();
  for (const p of players) await expect(p.page.getByTestId('role-reveal')).toBeVisible();

  const roleOf = new Map<string, Player>();
  for (const p of players) roleOf.set(await takeRole(p.page), p);
  const by = (role: string) => {
    const p = roleOf.get(role);
    if (!p) throw new Error(`Нет роли ${role}: ${[...roleOf.keys()].join(', ')}`);
    return p;
  };
  const mafia = by('Мафия');
  const don = by('Дон');
  const comm = by('Комиссар');
  const doctor = by('Доктор');
  const hunter = by('Охотник');
  const civ = by('Мирный житель');

  await shot(mafia.page, '08-role-mafia');
  for (const p of players) await p.page.getByTestId('role-ok').click();
  for (const p of players) await expect(p.page.locator('[data-scene="deck"]')).toHaveCount(0);

  // ── ночь 1 ──
  console.log('step: night1');
  await expect(civ.page.getByTestId('night-passive')).toBeVisible();
  await shot(civ.page, '09-night-civilian');

  await comm.page.getByTestId('night-move').getByRole('option', { name: don.name, exact: true }).click();
  await shot(comm.page, '09b-night-commissioner');
  await comm.page.getByTestId('night-move').getByRole('button', { name: 'Проверить' }).click();
  await expect(comm.page.getByTestId('move-done')).toBeVisible();

  await pickNightAbility(doctor.page, comm.name, /Лечить/);
  await civ.page.getByRole('button', { name: 'Завершить ночь' }).click();
  await hunter.page.getByRole('button', { name: 'Завершить ночь' }).click();

  // блокнот: мирный с меткой и редактором
  await civ.page.getByRole('button', { name: 'Блокнот' }).click();
  await expect(civ.page.getByTestId('suspect-notes')).toBeVisible();
  await civ.page.getByTestId('suspect-notes').getByRole('button', { name: mafia.name }).click();
  await civ.page.getByTestId('tag-editor').getByRole('button', { name: 'Чёрный' }).click();
  await civ.page.getByLabel('Написать…').fill(`${mafia.name} ведёт себя подозрительно`);
  await civ.page.getByRole('button', { name: 'Отправить' }).click();
  await shot(civ.page, '11-notebook-civilian');
  await civ.page.keyboard.press('Escape');

  // блокнот: чат мафии
  await mafia.page.getByRole('button', { name: 'Блокнот' }).click();
  await mafia.page.getByLabel('Написать…').fill(`Уберём ${hunter.name}?`);
  await mafia.page.getByRole('button', { name: 'Отправить' }).click();
  await mafia.page.keyboard.press('Escape');

  await don.page.getByRole('button', { name: 'Блокнот' }).click();
  await don.page.getByLabel('Написать…').fill('Согласен, работаем тихо.');
  await don.page.getByRole('button', { name: 'Отправить' }).click();
  await shot(don.page, '11b-notebook-mafia');
  await don.page.keyboard.press('Escape');

  // согласование жертвы мафии: жёлтый → зелёный → принять
  await mafia.page.getByTestId('night-mafia-vote').getByRole('option', { name: hunter.name, exact: true }).click();
  await expect(don.page.getByTestId('mafia-consensus-status')).toBeVisible();
  await shot(don.page, '10-night-mafia-yellow');
  await don.page.getByTestId('night-mafia-vote').getByRole('option', { name: hunter.name, exact: true }).click();
  await expect(don.page.getByTestId('mafia-accept')).toBeEnabled();
  await shot(don.page, '10b-night-mafia-green');
  await mafia.page.getByTestId('mafia-accept').click();
  await don.page.getByTestId('mafia-accept').click();

  // решение охотника
  await expect(hunter.page.getByTestId('decision').first()).toBeVisible();
  await shot(hunter.page, '13-decision-hunter');
  await hunter.page.getByRole('button', { name: 'Не стрелять' }).click();

  // утро: итоги ночи у комиссара
  console.log('step: morning');
  for (const p of players) await expect(p.page.getByTestId('night-report')).toBeVisible();
  await shot(comm.page, '15-morning-commissioner');
  for (const p of players) await ready(p.page);

  // день 1: обсуждение
  console.log('step: day');
  await expect(host.page.locator('[data-stage="discussion"]')).toBeVisible();
  await shot(host.page, '16-discussion');
  await host.page.getByTestId('start-vote').click();

  // день 1: голосование
  console.log('step: vote');
  await expect(civ.page.locator('[data-stage="day"]')).toBeVisible();
  for (const p of [comm, doctor, civ]) {
    await p.page.getByRole('option', { name: don.name, exact: true }).click();
    await p.page.getByRole('button', { name: 'Проголосовать' }).click();
  }
  await mafia.page.getByRole('option', { name: civ.name, exact: true }).click();
  await mafia.page.getByRole('button', { name: 'Проголосовать' }).click();
  await don.page.getByRole('option', { name: civ.name, exact: true }).click();
  await shot(don.page, '17-vote');
  await don.page.getByRole('button', { name: 'Проголосовать' }).click();

  // вечер: приговор
  for (const p of players) await expect(p.page.getByTestId('verdict')).toBeVisible();
  await shot(civ.page, '18-evening-verdict');
  for (const p of players) await ready(p.page);

  // ночь 2: мафия убивает комиссара, мирные заканчивают
  await pickNightAbility(comm.page, mafia.name, /Проверить/);
  await pickNightAbility(doctor.page, civ.name, /Лечить/);
  await civ.page.getByRole('button', { name: 'Завершить ночь' }).click();
  await mafia.page.getByTestId('night-mafia-vote').getByRole('option', { name: comm.name, exact: true }).click();
  await mafia.page.getByTestId('night-mafia-vote').getByRole('button', { name: 'Убить выбранного' }).click();

  for (const p of players) await expect(p.page.getByTestId('night-report')).toBeVisible();
  for (const p of players) await ready(p.page);

  // день 2: казним мафию → финал
  console.log('step: final');
  await host.page.getByTestId('start-vote').click();
  for (const p of [doctor, civ]) {
    await p.page.getByRole('option', { name: mafia.name, exact: true }).click();
    await p.page.getByRole('button', { name: 'Проголосовать' }).click();
  }
  await mafia.page.getByRole('option', { name: civ.name, exact: true }).click();
  await mafia.page.getByRole('button', { name: 'Проголосовать' }).click();

  for (const p of players) await expect(p.page.getByTestId('verdict')).toBeVisible({ timeout: 30_000 });
  for (const p of players) await ready(p.page);
  for (const p of players) await expect(p.page.getByTestId('finale')).toBeVisible();
  for (const p of players) await p.page.getByTestId('finale-ok').click();
  await expect(host.page.getByTestId('final')).toBeVisible();
  await shot(host.page, '21-final');

  for (const p of players) await p.context.close();
});
