/**
 * Помощники e2e: создать комнату, войти, «сыграть ход» за вкладку-игрока, запустить ботов.
 * Вкладка действует только через интерфейс — как живой игрок.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Browser, type BrowserContext, type Page, devices, expect } from '@playwright/test';

export const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
export const SERVER = 'http://127.0.0.1:8787';

export interface Player {
  name: string;
  context: BrowserContext;
  page: Page;
  errors: string[];
}

/** Отдельный контекст браузера — отдельный «телефон» со своим хранилищем. */
export async function newPlayer(browser: Browser, name: string): Promise<Player> {
  const baseURL = process.env.PW_BASE_URL ?? 'http://127.0.0.1:5173';
  const context = await browser.newContext({ ...devices['Pixel 7'], locale: 'ru-RU', baseURL });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(`Ошибка на странице ${name}: ${error.message}`);
  });
  return { name, context, page, errors };
}

export function assertNoPageErrors(players: readonly Player[]): void {
  const all = players.flatMap((p) => p.errors);
  if (all.length > 0) throw new Error(all.join('\n'));
}

export async function createRoom(page: Page, name: string, password: string, narrator = false): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Создать комнату' }).click();
  await page.getByLabel('Ваше имя').fill(name);
  await page.getByLabel('Пароль комнаты').fill(password);
  if (narrator) await page.getByRole('radio', { name: 'Ведущий' }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  const code = page.getByTestId('room-code');
  await expect(code).toBeVisible();
  return (await code.textContent())?.trim() ?? '';
}

export async function joinByLink(page: Page, code: string, name: string, password: string): Promise<void> {
  await page.goto(`/r/${code}`);
  await page.getByLabel('Ваше имя').fill(name);
  await page.getByLabel('Пароль комнаты').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByTestId('room-code')).toHaveText(code);
}

async function visible(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().isVisible().catch(() => false);
}

async function clickIfVisible(page: Page, selector: string): Promise<boolean> {
  const target = page.locator(selector).first();
  if (!(await target.isVisible().catch(() => false))) return false;
  // неудачный клик (элемент перекрыт) — не действие: пусть сработают следующие ветки
  return target.click({ timeout: 3000 }).then(() => true).catch(() => false);
}

/** Выбрать в сетке первых доступных игроков и нажать главную кнопку панели. */
async function playPicker(scope: ReturnType<Page['locator']>, mainButton: RegExp | string): Promise<boolean> {
  try {
    return await playPickerUnsafe(scope, mainButton);
  } catch (error) {
    // экран сменился посреди хода (пришёл новый снимок) — попробуем на следующем круге
    if (process.env.E2E_DEBUG) console.log('playPicker:', String(error).slice(0, 400));
    return false;
  }
}

async function playPickerUnsafe(scope: ReturnType<Page['locator']>, mainButton: RegExp | string): Promise<boolean> {
  // в общей ночной панели (uniform) недоступные не помечены — берём всех, лишние нажатия игнорируются
  const options = scope.locator('[role="option"]:not([aria-disabled="true"])');
  const count = await options.count();
  const main = typeof mainButton === 'string' ? scope.getByTestId(mainButton) : scope.getByRole('button', { name: mainButton });
  if (count === 0) {
    // выбрать некого — пропуск / воздержаться
    const skip = scope.getByRole('button', { name: /Пропустить|Воздержаться|Не стрелять/ });
    if (await skip.count()) {
      await skip.first().click({ timeout: 3000 });
      return true;
    }
    return false;
  }
  // случайная цель, чтобы партии отличались; двухцелевые способности — две цели
  const first = Math.floor(Math.random() * count);
  await options.nth(first).click({ timeout: 3000 });
  if ((await main.count()) === 0) return false;
  if (await main.isDisabled({ timeout: 2000 })) await options.nth((first + 1) % count).click({ timeout: 3000 });
  if (await main.isDisabled({ timeout: 2000 })) return false;
  await main.click({ timeout: 3000 });
  return true;
}

export type StepResult = 'acted' | 'idle' | 'final';

/**
 * Сцена «Колода»: первый тап берёт карту со стола, затем ждём окончания анимации до кнопки «Я ознакомился с ролью».
 * Возвращает название роли (из открытой карты).
 */
export async function takeRole(page: Page): Promise<string> {
  const scene = page.locator('[data-scene="deck"]');
  await expect(scene).toBeVisible();
  const ok = page.getByTestId('role-ok');
  if (!(await ok.isVisible())) {
    await scene.click({ position: { x: 30, y: 120 } });
  }
  await expect(ok).toBeVisible({ timeout: 12_000 });
  return (await page.getByTestId('revealed-role').getAttribute('aria-label')) ?? '';
}

/** Один ход вкладки-игрока: досмотреть сцену, сходить ночью, проголосовать, решить. */
export async function playStep(page: Page, options: { host?: boolean } = {}): Promise<StepResult> {
  const r = await playStepInner(page, options);
  if (process.env.E2E_DEBUG) console.log('ret', lastBranch, r);
  return r;
}

let lastBranch = '';

async function playStepInner(page: Page, options: { host?: boolean } = {}): Promise<StepResult> {
  lastBranch = 'role-ok';
  if (await clickIfVisible(page, '[data-testid="role-ok"]')) return 'acted';
  lastBranch = 'deck';
  if (await visible(page, '[data-scene="deck"]')) {
    // тап по сцене: к колоде → взять карту → к концу
    await page.locator('[data-scene="deck"]').click({ position: { x: 30, y: 120 }, timeout: 3000 }).catch(() => undefined);
    return 'acted';
  }
  lastBranch = 'report';
  if (await clickIfVisible(page, '[data-testid="report-ready"]')) return 'acted';
  // идёт сцена (утро) — тап пропускает анимацию к сводке с «Готов»
  lastBranch = 'scene';
  const scene = page.locator('[data-scene="morning"]');
  if ((await scene.isVisible().catch(() => false)) && !(await page.getByTestId('report-ready').isVisible().catch(() => false))) {
    await scene.click({ position: { x: 20, y: 60 }, timeout: 3000 }).catch(() => undefined);
    return 'acted';
  }
  lastBranch = 'finale';
  if (await clickIfVisible(page, '[data-testid="finale-ok"]')) return 'acted';
  if (await visible(page, '[data-testid="final"]')) return 'final';
  // своя способность чёрных — в «Блокноте»
  lastBranch = 'side';
  const side = page.locator('[data-testid="side-ability"][data-done="0"]').first();
  if (await side.isVisible().catch(() => false)) {
    return (await playPicker(side, 'side-apply')) ? 'acted' : 'idle';
  }
  lastBranch = 'dialog';
  if (await visible(page, '[role="dialog"]')) {
    await page.keyboard.press('Escape');
    return 'acted';
  }

  const narrator = await visible(page, '[data-testid="narrator"]');
  const staged = page.locator('[data-stage]');
  const stage = (await staged.count()) > 0 ? await staged.first().getAttribute('data-stage', { timeout: 2000 }).catch(() => null) : null;
  if (narrator) {
    const stageText = await page.locator('header').first().textContent();
    if (stageText?.includes('Обсуждение')) return (await clickIfVisible(page, '[data-testid="narrator-advance"]')) ? 'acted' : 'idle';
    return 'idle';
  }

  if (stage === 'night') {
    const passive = page.getByTestId('night-passive');
    if (await passive.isVisible().catch(() => false)) {
      const btn = passive.getByRole('button').first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click({ timeout: 3000 }).catch(() => undefined);
        return 'acted';
      }
    }
    const soloCons = page.getByTestId('solo-consigliere-card');
    if (await soloCons.isVisible().catch(() => false)) {
      const opts = soloCons.locator('[role="option"]:not([aria-disabled="true"])');
      if ((await opts.count()) > 0) {
        await opts.first().click({ timeout: 3000 }).catch(() => undefined);
        const btn = soloCons.getByRole('button', { name: /Убрать цель|Навести справки/ }).first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click({ timeout: 3000 }).catch(() => undefined);
          return 'acted';
        }
      }
      const skip = soloCons.getByRole('button', { name: 'Пропустить ночь' });
      if (await skip.isVisible().catch(() => false)) {
        await skip.click({ timeout: 3000 }).catch(() => undefined);
        return 'acted';
      }
    }
    const mafiaVote = page.getByTestId('night-mafia-vote');
    if (await mafiaVote.isVisible().catch(() => false)) {
      const accept = mafiaVote.getByTestId('mafia-accept');
      if ((await accept.count()) > 0) {
        if (!(await accept.isDisabled().catch(() => true))) {
          await accept.click({ timeout: 3000 }).catch(() => undefined);
          return 'acted';
        }
        // командный режим: все боты-вкладки выбирают первую доступную цель -> зелёный -> Принять
        const yellow = mafiaVote.locator('[role="option"][data-tone="yellow"]');
        const green = mafiaVote.locator('[role="option"][data-tone="green"]');
        if ((await green.count()) === 0) {
          const target = (await yellow.count()) > 0 ? yellow.first() : mafiaVote.locator('[role="option"]:not([aria-disabled="true"])').first();
          if ((await target.count()) > 0) {
            await target.click({ timeout: 3000 }).catch(() => undefined);
            return 'acted';
          }
          const skipBtn = mafiaVote.getByRole('button', { name: /Предложить: не убивать|Не убивать/ }).first();
          if (await skipBtn.isVisible().catch(() => false)) {
            await skipBtn.click({ timeout: 3000 }).catch(() => undefined);
            return 'acted';
          }
        }
      } else if (!(await mafiaVote.getByTestId('mafia-accepted').isVisible().catch(() => false))) {
        // соло-мафия
        const opts = mafiaVote.locator('[role="option"]:not([aria-disabled="true"])');
        if ((await opts.count()) > 0) {
          await opts.first().click({ timeout: 3000 }).catch(() => undefined);
          const killBtn = mafiaVote.getByRole('button', { name: 'Убрать цель' });
          if (await killBtn.isVisible().catch(() => false)) {
            await killBtn.click({ timeout: 3000 }).catch(() => undefined);
            return 'acted';
          }
        }
        const noKill = mafiaVote.getByRole('button', { name: 'Не убивать этой ночью' });
        if (await noKill.isVisible().catch(() => false)) {
          await noKill.click({ timeout: 3000 }).catch(() => undefined);
          return 'acted';
        }
      }
    }
    const abilityPanel = page.locator('[data-testid="side-ability"], [data-testid="night-move"]').first();
    if (await abilityPanel.isVisible().catch(() => false)) {
      const options = abilityPanel.locator('[role="option"]:not([aria-disabled="true"])');
      const count = await options.count();
      const actionButtons = abilityPanel.locator('.mt-4 button');
      const main = actionButtons.first();
      if (count > 0 && (await actionButtons.count()) > 0) {
        const first = Math.floor(Math.random() * count);
        await options.nth(first).click({ timeout: 3000 }).catch(() => undefined);
        if (await main.isDisabled({ timeout: 1000 }).catch(() => false)) {
          await options.nth((first + 1) % count).click({ timeout: 3000 }).catch(() => undefined);
        }
        if (!(await main.isDisabled({ timeout: 1000 }).catch(() => true))) {
          await main.click({ timeout: 3000 }).catch(() => undefined);
          return 'acted';
        }
      }
      const skip = abilityPanel.getByRole('button', { name: /Пропустить/ }).first();
      if (await skip.isVisible().catch(() => false)) {
        await skip.click({ timeout: 3000 }).catch(() => undefined);
        return 'acted';
      }
    }
    return 'idle';
  }
  if (stage === 'day') {
    const panel = page.locator('section.panel').filter({ has: page.getByRole('listbox') }).first();
    if (await panel.isVisible().catch(() => false)) {
      const ok = await playPicker(panel, /Проголосовать|Выдать щит/);
      if (process.env.E2E_DEBUG) console.log('step', stage, ok);
      return ok ? 'acted' : 'idle';
    }
    return 'idle';
  }
  if (stage === 'decision') {
    const decision = page.getByTestId('decision');
    if (!(await decision.isVisible().catch(() => false))) return 'idle';
    const judge = decision.getByRole('button', { name: /Оставить приговор|Пусть свершится/ });
    if (await judge.count()) {
      await judge.click();
      return 'acted';
    }
    return (await playPicker(decision, /Выстрелить|Взорвать/)) ? 'acted' : 'idle';
  }
  if (stage === 'discussion' && options.host) {
    return (await clickIfVisible(page, '[data-testid="start-vote"]')) ? 'acted' : 'idle';
  }
  return 'idle';
}

/** Играть, пока у всех вкладок не будет финала. */
export async function playUntilEnd(pages: Page[], hostPage: Page, limitMs = 200_000): Promise<void> {
  const started = Date.now();
  let idleRounds = 0;
  for (;;) {
    let acted = false;
    let finals = 0;
    for (const page of pages) {
      const result = await playStep(page, { host: page === hostPage });
      if (result === 'acted') acted = true;
      if (result === 'final') finals++;
    }
    if (finals === pages.length) return;
    if (Date.now() - started > limitMs) {
      const dump: string[] = [];
      for (const [i, page] of pages.entries()) {
        await page.screenshot({ path: `test-results/stuck-${i}.png` }).catch(() => undefined);
        const deck = await page
          .evaluate(() => {
            const el = document.querySelector('[data-scene="deck"]');
            if (!el) return 'нет колоды';
            const cs = getComputedStyle(el);
            return `колода: visibility=${cs.visibility} opacity=${cs.opacity} parentOpacity=${getComputedStyle(el.parentElement!.parentElement!).opacity}`;
          })
          .catch(() => '?');
        dump.push(`${deck}
${(await page.locator('body').innerText().catch(() => '')).slice(0, 800)}`);
      }
      throw new Error(`Партия не закончилась вовремя. Экраны:\n${dump.join('\n──────\n')}`);
    }
    idleRounds = acted ? 0 : idleRounds + 1;
    await pages[0]!.waitForTimeout(acted ? 150 : 400);
    if (idleRounds === 25) {
      // все ждут — например, решения игрока, который вышел: хост жмёт «дальше»
      await hostAdvance(hostPage);
      idleRounds = 0;
    }
  }
}

export async function hostAdvance(page: Page): Promise<void> {
  if (await clickIfVisible(page, '[data-testid="narrator-advance"]')) return;
  const menu = page.getByRole('button', { name: 'Хост' });
  if (!(await menu.isVisible().catch(() => false))) return;
  await menu.click();
  const dialog = page.getByRole('dialog');
  const advance = dialog.getByRole('button').filter({ hasNotText: /лобби|Закрыть/ }).first();
  if (await advance.isVisible().catch(() => false)) await advance.click();
  else await page.keyboard.press('Escape');
}

/** Боты из `npm run bots` подсаживаются в комнату. */
export function startBots(code: string, password: string, count: number): { stop: () => void; output: () => string } {
  let log = '';
  const child: ChildProcess = spawn(
    'npm',
    ['run', 'bots', '--', '--url', SERVER, '--join', code, '--password', password, '--count', String(count), '--quiet'],
    { cwd: ROOT, shell: true, env: { ...process.env, NO_PROXY: '127.0.0.1,localhost' } },
  );
  child.stdout?.on('data', (chunk) => (log += String(chunk)));
  child.stderr?.on('data', (chunk) => (log += String(chunk)));
  return {
    stop: () => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else child.kill();
    },
    output: () => log,
  };
}
