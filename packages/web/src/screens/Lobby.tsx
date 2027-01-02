/**
 * Лобби: код комнаты и приглашение, участники с онлайн-статусом, действия хоста, старт.
 * На широких экранах (ПК) раскладывается в 2 колонки: слева код и участники, справа настройки и запуск.
 */
import { AnimatePresence, motion } from 'framer-motion';
import { Suspense, useRef, useState } from 'react';
import { Screen } from '../App';
import { Avatar } from '../components/players';
import { IconBook, IconCog, IconCrown, IconDoor, IconEye, IconGuide, IconQr, IconShare } from '../components/icons';
import { Button, IconButton, LocalErrorBoundary, Panel, SectionTitle, Sheet, Toggle, cx, useConfirm } from '../components/ui';
import { t } from '../i18n';
import { createRetryableLazy } from '../lib/lazy';
import { copyText, shareLink } from '../lib/share';
import { inviteUrl } from '../net/config';
import { roomPassword } from '../net/session';
import { navigate } from '../router';
import { useRoomState, useStore } from '../store/context';
import { SettingsSummary } from './settings/SettingsSummary';

const settingsEntry = createRetryableLazy(() => import('./settings/SettingsSheet').then((m) => ({ default: m.SettingsSheet })));
const guideEntry = createRetryableLazy(() => import('../components/GameGuide').then((m) => ({ default: m.GameGuide })));
const rolesEntry = createRetryableLazy(() => import('../components/RoleReference').then((m) => ({ default: m.RoleReference })));
const qrEntry = createRetryableLazy(() => import('../components/QrCode').then((m) => ({ default: m.QrCode })));
const prefsEntry = createRetryableLazy(() => import('../components/PrefsSheet').then((m) => ({ default: m.PrefsSheet })));

const SettingsSheet = settingsEntry.Component;
const GameGuide = guideEntry.Component;
const RoleReference = rolesEntry.Component;
const QrCode = qrEntry.Component;
const PrefsSheet = prefsEntry.Component;

export function Lobby() {
  const store = useStore();
  const { room, memberId } = useRoomState();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [includePwd, setIncludePwd] = useState(true);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmNode, confirm] = useConfirm();
  if (!room) return null;

  const isHost = room.hostId === memberId;
  const players = room.members.filter((m) => m.playing);
  const narrator = room.settings.hostMode === 'narrator';
  const savedPwd = roomPassword(room.code);
  const shareUrl = inviteUrl(room.code);
  const qrUrl = inviteUrl(room.code, savedPwd && includePwd ? savedPwd : null);

  const share = async () => {
    const result = await shareLink({ title: t.appName, text: t.lobby.shareText(room.code), url: shareUrl });
    if (result === 'copied') store.toast(t.lobby.copied, 'success');
    if (result === 'failed') store.toast(t.lobby.copyFailed, 'error');
  };

  const copyQrLink = async () => {
    const result = await copyText(qrUrl);
    if (result === 'copied') store.toast('Ссылка скопирована', 'success');
    if (result === 'failed') store.toast(t.lobby.copyFailed, 'error');
  };

  const hasStartNotices = room.startIssues.length > 0 || room.startWarnings.length > 0;
  return (
    <Screen wide className={cx('safe-top lg:pb-12', hasStartNotices ? 'pb-72' : 'pb-52')}>
      <header className="flex items-center justify-between gap-2 pt-2">
        <IconButton label={t.connection.home} onClick={() => navigate('/')}>
          <IconDoor className="rotate-180" />
        </IconButton>
        <span className="flex min-w-0 flex-1 items-center justify-center gap-1.5 truncate text-xs font-bold tracking-[0.22em] text-gold-300/95 uppercase sm:tracking-[0.28em]">
          <span className="hidden text-[9px] text-gold-400/70 sm:inline" aria-hidden>◆</span>
          <span className="truncate">{t.lobby.title}</span>
          <span className="hidden text-[9px] text-gold-400/70 sm:inline" aria-hidden>◆</span>
        </span>
        <span className="flex shrink-0">
          <IconButton label={t.home.guide} onClick={() => setGuideOpen(true)}>
            <IconGuide />
          </IconButton>
          <IconButton label="Эффекты и звук" onClick={() => setPrefsOpen(true)}>
            <IconCog />
          </IconButton>
          <IconButton label={t.home.rules} onClick={() => setRolesOpen(true)}>
            <IconBook />
          </IconButton>
        </span>
      </header>

      <div className="lg:mt-6 lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
        {/* левая колонка: код + участники */}
        <div className="lg:col-span-5">
          <section className="mt-2 text-center lg:mt-0 lg:rounded-xl lg:border lg:border-gold-400/22 lg:bg-[#110f14]/82 lg:p-5">
            <p className="flex items-center justify-center gap-2 text-xs tracking-[0.22em] text-muted uppercase">
              <span className="hairline w-6" aria-hidden />
              <span className="text-[10px] text-gold-300/75" aria-hidden>◇</span>
              {t.lobby.code}
              <span className="text-[10px] text-gold-300/75" aria-hidden>◇</span>
              <span className="hairline w-6" aria-hidden />
            </p>
            <p data-testid="room-code" className="gold-text font-display text-[52px] leading-[1.1] font-bold tracking-[0.16em] drop-shadow-[0_4px_14px_rgba(0,0,0,0.9)] lining-nums tabular-nums">
              {room.code}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <Button tone="gold" size="sm" onClick={() => setQrOpen(true)} data-testid="open-qr">
                <IconQr size={16} /> QR-код
              </Button>
              <Button tone="ghost" size="sm" onClick={share}>
                <IconShare size={16} /> {t.lobby.share}
              </Button>
            </div>
          </section>

          <Panel className="mt-5 lg:mt-4">
            <SectionTitle aside={<span className="text-xs text-muted">{t.lobby.playersCount(players.length)}</span>}>
              {t.lobby.members}
            </SectionTitle>
            <ul className="divide-y divide-white/6">
              <AnimatePresence initial={false}>
                {room.members.map((m) => {
                  const open = selected === m.id && isHost && m.id !== memberId;
                  return (
                    <motion.li
                      key={m.id}
                      layout
                      initial={{ opacity: 0, x: -12 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 12 }}
                      data-testid="member"
                    >
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 py-2.5 text-left"
                        onClick={() => setSelected(open ? null : m.id)}
                        disabled={!isHost || m.id === memberId}
                      >
                        <Avatar name={m.name} id={m.id} online={m.online} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-[15px] font-semibold">{m.name}</span>
                            {m.id === memberId ? <span className="shrink-0 whitespace-nowrap text-xs text-gold-300">({t.common.you})</span> : null}
                          </span>
                          <span className={cx('text-xs', m.online ? 'text-ok' : 'text-faint')}>
                            {m.online ? t.common.online : t.common.offline}
                            {!m.playing ? ` · ${t.common.narrator}` : ''}
                          </span>
                        </span>
                        {m.isHost ? (
                          <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-gold-300">
                            <IconCrown size={16} /> {t.common.host}
                          </span>
                        ) : null}
                      </button>
                      <AnimatePresence>
                        {open ? (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="flex gap-2 overflow-hidden pb-3"
                          >
                            <Button
                              tone="ghost"
                              size="sm"
                              onClick={() => {
                                setSelected(null);
                                void store.transferHost(m.id);
                              }}
                            >
                              <IconCrown size={14} /> {t.lobby.makeHost}
                            </Button>
                            <Button
                              tone="wine"
                              size="sm"
                              onClick={() =>
                                confirm(t.lobby.confirmKick(m.name), () => {
                                  setSelected(null);
                                  void store.kick(m.id);
                                })
                              }
                            >
                              {t.lobby.kick}
                            </Button>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </Panel>
        </div>

        {/* правая колонка: настройки, предупреждения и старт */}
        <div className="lg:col-span-7">
          <Panel className="mt-4 lg:mt-0">
            <SectionTitle
              aside={
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gold-400/35 bg-black/35 px-3 text-sm font-semibold text-paper/90 transition hover:border-gold-300/65 hover:text-gold-200 active:scale-[0.98]"
                >
                  {isHost ? <IconCog size={16} className="text-gold-300/90" /> : <IconEye size={16} className="text-gold-300/90" />}
                  {isHost ? t.lobby.settings : t.lobby.viewSettings}
                </button>
              }
            >
              {t.lobby.viewSettings}
            </SectionTitle>
            <SettingsSummary room={room} />
          </Panel>

          {isHost && narrator ? <p className="mt-4 text-center text-sm text-gold-200/80">{t.lobby.narratorNote}</p> : null}

          {/* одна панель действий: фиксированная снизу на телефоне, встроенная справа на ПК */}
          <footer className="safe-bottom fixed inset-x-0 bottom-0 z-10 bg-gradient-to-t from-ink via-ink/96 to-transparent px-4 pt-6 lg:static lg:mt-5 lg:bg-none lg:p-0">
            <div className="mx-auto max-w-md space-y-2 lg:max-w-none">
              {room.startIssues.length > 0 || room.startWarnings.length > 0 ? (
                <div className="max-h-28 space-y-1.5 overflow-y-auto text-xs leading-snug lg:max-h-none lg:text-sm" data-testid="start-issues">
                  {room.startIssues.length > 0 ? (
                    <div className="rounded-xl border border-danger/35 bg-[#1e0a0e]/92 px-3 py-2 backdrop-blur-sm lg:p-3">
                      <p className="mb-0.5 font-semibold text-danger">{t.lobby.cannotStart}</p>
                      <ul className="list-disc space-y-0.5 pl-4 text-paper/85">
                        {room.startIssues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {room.startWarnings.length > 0 ? (
                    <div className="rounded-xl border border-warn/35 bg-[#1f160a]/92 px-3 py-2 backdrop-blur-sm lg:p-3">
                      <p className="mb-0.5 font-semibold text-warn">{t.lobby.warnings}</p>
                      <ul className="list-disc space-y-0.5 pl-4 text-paper/80">
                        {room.startWarnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {isHost ? (
                <Button
                  block
                  size="lg"
                  disabled={starting || room.startIssues.length > 0}
                  onClick={async () => {
                    if (startingRef.current || starting) return;
                    startingRef.current = true;
                    setStarting(true);
                    try {
                      await store.start();
                    } finally {
                      startingRef.current = false;
                      setStarting(false);
                    }
                  }}
                >
                  {t.lobby.start}
                </Button>
              ) : (
                <p className="py-3 text-center text-[15px] text-paper/80">{t.lobby.waitHost}…</p>
              )}
              <button
                type="button"
                className="w-full py-1.5 text-center text-sm text-muted hover:text-paper"
                onClick={() =>
                  confirm(t.lobby.confirmLeave, async () => {
                    const reply = await store.leave();
                    if (reply.ok) navigate('/');
                  })
                }
              >
                {t.lobby.leave}
              </button>
            </div>
          </footer>
        </div>
      </div>

      {settingsOpen ? (
        <LocalErrorBoundary overlay resetKey={settingsOpen} onError={settingsEntry.reset} onClose={() => setSettingsOpen(false)}>
          <Suspense fallback={null}>
            <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} editable={isHost} />
          </Suspense>
        </LocalErrorBoundary>
      ) : null}
      <Sheet open={rolesOpen} onClose={() => setRolesOpen(false)} title={t.home.rules} size="lg">
        {rolesOpen ? (
          <LocalErrorBoundary resetKey={rolesOpen} onError={rolesEntry.reset} onClose={() => setRolesOpen(false)}>
            <Suspense fallback={null}>
              <RoleReference rules={room.settings.rules} />
            </Suspense>
          </LocalErrorBoundary>
        ) : null}
      </Sheet>
      <Sheet open={guideOpen} onClose={() => setGuideOpen(false)} title={t.home.guide} size="lg">
        {guideOpen ? (
          <LocalErrorBoundary resetKey={guideOpen} onError={guideEntry.reset} onClose={() => setGuideOpen(false)}>
            <Suspense fallback={null}>
              <GameGuide rules={room.settings.rules} />
            </Suspense>
          </LocalErrorBoundary>
        ) : null}
      </Sheet>
      <Sheet open={qrOpen} onClose={() => setQrOpen(false)} title="Вход по QR-коду">
        <div className="flex flex-col items-center gap-4 pb-2 text-center">
          {qrOpen ? (
            <LocalErrorBoundary resetKey={qrOpen} onError={qrEntry.reset} onClose={() => setQrOpen(false)}>
              <Suspense fallback={null}>
                <QrCode value={qrUrl} size={232} />
              </Suspense>
            </LocalErrorBoundary>
          ) : null}
          <div className="w-full">
            <div className="flex items-center justify-center gap-2.5">
              <span className="h-px w-10 bg-gradient-to-r from-transparent to-gold-400/55" aria-hidden />
              <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
              <p className="gold-text font-sans text-3xl font-extrabold tracking-[0.18em] lining-nums tabular-nums">
                {room.code}
              </p>
              <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
              <span className="h-px w-10 bg-gradient-to-l from-transparent to-gold-400/55" aria-hidden />
            </div>
            <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">
              {savedPwd && includePwd
                ? 'Наведите камеру — пароль подставится сам, останется ввести только имя.'
                : 'Наведите камеру, чтобы открыть комнату. Понадобится ввести пароль.'}
            </p>
          </div>
          {savedPwd ? (
            <div className="w-full rounded-xl border border-gold-400/22 bg-black/35 px-3.5 py-1 text-left">
              <Toggle
                checked={includePwd}
                onChange={setIncludePwd}
                label="Включить пароль в QR"
                description="Игрокам не придётся вводить пароль вручную."
              />
            </div>
          ) : null}
          <Button tone="ghost" block onClick={copyQrLink}>
            Скопировать ссылку
          </Button>
        </div>
      </Sheet>
      {prefsOpen ? (
        <LocalErrorBoundary overlay resetKey={prefsOpen} onError={prefsEntry.reset} onClose={() => setPrefsOpen(false)}>
          <Suspense fallback={null}>
            <PrefsSheet open={prefsOpen} onClose={() => setPrefsOpen(false)} />
          </Suspense>
        </LocalErrorBoundary>
      ) : null}
      {confirmNode}
    </Screen>
  );
}
