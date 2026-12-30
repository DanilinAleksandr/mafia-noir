import { LIMITS } from '@mafia/protocol';
import type { HostMode } from '@mafia/protocol';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Screen } from '../App';
import { IconLock } from '../components/icons';
import { TopBar } from '../components/TopBar';
import { Button, Field, Panel, Segmented } from '../components/ui';
import { t } from '../i18n';
import { ApiError, createRoom } from '../net/api';
import { rememberNickname, rememberRoomPassword, savedNickname, storeSession } from '../net/session';
import { navigate } from '../router';

export function CreateRoom() {
  const [name, setName] = useState(() => savedNickname());
  const [password, setPassword] = useState('');
  const [hostMode, setHostMode] = useState<HostMode>('player');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) return setError('Введите имя');
    if (!password) return setError('Придумайте пароль');
    setBusy(true);
    setError(null);
    try {
      const created = await createRoom({ name: cleanName, password, hostMode });
      if (!mountedRef.current) return;
      storeSession({ code: created.code, memberId: created.memberId, name: cleanName, token: created.token });
      rememberNickname(cleanName);
      rememberRoomPassword(created.code, password);
      navigate(`/r/${created.code}`, { replace: true });
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof ApiError ? e.message : t.errors.unknown);
      setBusy(false);
    }
  };

  return (
    <Screen className="safe-bottom">
      <TopBar title={t.entry.createTitle} onBack={() => navigate('/')} />
      <form onSubmit={submit} className="my-auto flex flex-col gap-5 pt-2 pb-10">
        <Panel className="space-y-4 p-5">
          <Field
            label={t.entry.name}
            placeholder={t.entry.namePlaceholder}
            value={name}
            maxLength={LIMITS.nameMax}
            autoComplete="nickname"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label={t.entry.password}
            placeholder={t.entry.passwordPlaceholder}
            hint={t.entry.passwordHint}
            value={password}
            maxLength={LIMITS.passwordMax}
            autoComplete="off"
            rightIcon={<IconLock size={17} />}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div>
            <span className="mb-1.5 block text-xs font-semibold tracking-[0.14em] text-muted uppercase">{t.entry.hostMode}</span>
            <Segmented
              label={t.entry.hostMode}
              value={hostMode}
              onChange={setHostMode}
              options={[
                { value: 'player', label: t.hostModes.player.name },
                { value: 'narrator', label: t.hostModes.narrator.name },
              ]}
            />
            <p className="mt-2 text-xs leading-snug text-muted">{t.hostModes[hostMode].description}</p>
          </div>
        </Panel>
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" block size="lg" disabled={busy}>
          {busy ? t.common.loading : t.entry.submitCreate}
        </Button>
      </form>
    </Screen>
  );
}
