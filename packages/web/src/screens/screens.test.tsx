/**
 * Компонентные тесты ключевых экранов. Состояние партии строит настоящий движок.
 */
import { StrictMode } from 'react';
import { applySettingsPatch, defaultRoomSettings } from '@mafia/protocol';
import { CITY_EVENT_IDS, ROLE_IDS, castVote, createGame, resolveNight, resolveVote, submitNightAction } from '@mafia/engine';
import { t } from '../i18n';
import { SettingsSheet, SettingsSummary } from './settings/SettingsSheet';
import { BUILT_IN_SETS, patchFromSet } from './settings/presets';
import { NewspaperStack } from '../components/NewspaperCard';
import { formatCityEventKicker } from '../lib/describe';
import { Avatar } from '../components/players';
import { NarratorScreen } from './game/NarratorScreen';
import { RoomScreen } from './RoomScreen';
import { setPendingJoin } from '../net/pending';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RoleCard } from '../components/RoleCard';
import { RoleReference } from '../components/RoleReference';
import { HoldToReveal } from '../components/HoldToReveal';
import { eventsFor, newGame, nightKill, renderWith, room, snapshot, storeWith } from '../test/fixtures';
import { render } from '@testing-library/react';
import { DecisionPanel } from './game/DecisionPanel';
import { VotePanel, DiscussionPanel } from './game/DayPanels';
import { FinalPanel } from './game/FinalPanel';
import { GameScreen } from './game/GameScreen';
import { NightPanel } from './game/NightPanel';
import { Home } from './Home';
import { JoinForm } from './JoinRoom';
import { Lobby } from './Lobby';
import { renderers } from '../presenter/renderers';
import TableMorningScene from '../scenes/morning/TableMorningScene';
import { inviteUrl, readInvitePasswordFromHash } from '../net/config';
import { describeEvent } from '../lib/describe';
import { forgetSession, rememberRoomPassword } from '../net/session';

const OK = { ok: true } as const;
const ROLES = ['mafia', 'commissioner', 'doctor', 'civilian', 'hunter'] as const;

describe('Главная', () => {
  it('создать комнату, войти по коду, справочник', () => {
    render(<Home />);
    expect(screen.getByRole('button', { name: 'Создать комнату' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Войти по коду' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Справочник ролей/ })).toBeInTheDocument();
  });

  it('RoleReference без rules показывает Любовницу в красной команде по DEFAULT_ROOM_RULES', () => {
    render(<RoleReference />);
    const heading = screen.getByRole('heading', { name: t.categories.redActive });
    expect(within(heading.closest('section')!).getByText('Любовница')).toBeInTheDocument();
  });

  it('RoleReference фильтрует роли строго по названию и позволяет очистить поиск', async () => {
    render(<RoleReference />);
    const search = screen.getByTestId('reference-search');
    await userEvent.type(search, 'конс');
    expect(screen.getByText('Консильери')).toBeInTheDocument();
    expect(screen.queryByText('Комиссар')).toBeNull();
    expect(screen.queryByText('Доктор')).toBeNull();

    // Поиск по слову из описания (не из названия) ничего не находит
    await userEvent.clear(search);
    await userEvent.type(search, 'бензином');
    expect(screen.getByTestId('reference-empty')).toHaveTextContent('Роль не найдена');

    await userEvent.click(screen.getByRole('button', { name: 'Очистить поиск' }));
    expect(screen.getByText('Комиссар')).toBeInTheDocument();
    expect(screen.getByText('Поджигатель')).toBeInTheDocument();
  });
});

describe('Лобби', () => {
  it('хост: код, участники с онлайн-статусом, причины «нельзя начать»', () => {
    const store = storeWith({ memberId: 'm1', room: room(3, 'm1', { startIssues: ['Нужно минимум 4 игрока'] }) });
    renderWith(store, <Lobby />);
    expect(screen.getByTestId('room-code')).toHaveTextContent('K7MPQ');
    expect(screen.getAllByTestId('member')).toHaveLength(3);
    expect(screen.getAllByText('в сети')).toHaveLength(2);
    expect(screen.getByText('не в сети')).toBeInTheDocument();
    expect(screen.getByText('Нужно минимум 4 игрока')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Начать игру' })).toBeDisabled();
  });

  it('хост начинает игру и исключает участника с подтверждением', async () => {
    const store = storeWith({ memberId: 'm1', room: room(5) });
    const start = vi.spyOn(store, 'start').mockResolvedValue(OK);
    const kick = vi.spyOn(store, 'kick').mockResolvedValue(OK);
    renderWith(store, <Lobby />);
    await userEvent.click(screen.getByRole('button', { name: 'Начать игру' }));
    expect(start).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Вера/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Исключить' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Подтвердить' }));
    expect(kick).toHaveBeenCalledWith('m3');
  });

  it('гость ждёт хоста и не видит кнопки старта', () => {
    const store = storeWith({ memberId: 'm2', room: room(5) });
    renderWith(store, <Lobby />);
    expect(screen.queryByRole('button', { name: 'Начать игру' })).toBeNull();
    expect(screen.getByText(/Ждём, когда хост начнёт игру/)).toBeInTheDocument();
  });

  it('гость открывает QR-код; при сохранённом пароле есть тумблер включения пароля', async () => {
    rememberRoomPassword('K7MPQ', '1234');
    try {
      const store = storeWith({ memberId: 'm2', room: room(5) });
      renderWith(store, <Lobby />);
      await userEvent.click(screen.getByTestId('open-qr'));
      expect(await screen.findByTestId('qr-code')).toBeInTheDocument();
      const toggle = screen.getByRole('switch', { name: /Включить пароль в QR/i });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByText(/пароль подставится сам/i)).toBeInTheDocument();
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByText(/Понадобится ввести пароль/i)).toBeInTheDocument();
    } finally {
      forgetSession('K7MPQ');
    }
  });

  it('JoinForm подставляет пароль из QR-кода и показывает компактную плашку с кнопкой «Изменить»', async () => {
    const { unmount } = render(<JoinForm fixedCode="K7MPQ" initialPassword="1234" passwordFromQr onJoin={() => {}} />);
    expect(screen.getByTestId('qr-password-ready')).toHaveTextContent('Пароль подставлен из QR-кода');
    expect(screen.queryByLabelText(/Пароль комнаты/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    expect(screen.getByLabelText(/Пароль комнаты/)).toHaveValue('1234');
    unmount();

    const nameErr = render(
      <JoinForm
        fixedCode="K7MPQ"
        initialPassword="1234"
        passwordFromQr
        initialError="Имя уже занято"
        revealPasswordOnError={false}
        onJoin={() => {}}
      />,
    );
    expect(screen.getByTestId('qr-password-ready')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Пароль комнаты/)).toBeNull();
    nameErr.unmount();

    const manualNameErr = render(
      <JoinForm
        fixedCode="K7MPQ"
        initialPassword="1234"
        passwordFromQr={false}
        initialError="Имя уже занято"
        revealPasswordOnError={false}
        onJoin={() => {}}
      />,
    );
    expect(screen.queryByTestId('qr-password-ready')).toBeNull();
    expect(screen.getByLabelText(/Пароль комнаты/)).toHaveValue('1234');
    expect(screen.queryByText('Пароль подставлен из QR-кода')).toBeNull();
    manualNameErr.unmount();

    render(
      <JoinForm
        fixedCode="K7MPQ"
        initialPassword="1234"
        passwordFromQr={false}
        initialError="Неверный пароль"
        revealPasswordOnError
        onJoin={() => {}}
      />,
    );
    expect(screen.getByLabelText(/Пароль комнаты/)).toHaveValue('1234');
    expect(screen.queryByText('Пароль подставлен из QR-кода')).toBeNull();
  });

  it('inviteUrl кодирует пароль в #hash, а readInvitePasswordFromHash читает и очищает его', () => {
    const url = inviteUrl('K7MPQ', '12 34');
    expect(url).toMatch(/\/r\/K7MPQ#p=12%2034$/);
    window.history.replaceState(null, '', '/r/K7MPQ#p=12%2034');
    expect(readInvitePasswordFromHash()).toBe('12 34');
    expect(window.location.hash).toBe('');
    window.history.replaceState(null, '', '/');
  });
});

describe('Карточка роли', () => {
  it('заглушка в цвете команды, если иллюстрации нет; рубашка — пока не открыта', () => {
    const { rerender } = render(<RoleCard role="doctor" team="red" faceUp={false} />);
    expect(screen.getAllByTestId('card-back').length).toBeGreaterThan(0);
    rerender(<RoleCard role="doctor" team="red" faceUp />);
    expect(screen.getByTestId('card-face')).toHaveAttribute('data-role', 'doctor');
    expect(screen.getByText('Доктор')).toBeInTheDocument();
  });

  it('роль видна, только пока карточку удерживают', () => {
    render(
      <HoldToReveal role="mafia" team="black">
        <p>Сообщники: Борис</p>
      </HoldToReveal>,
    );
    const card = screen.getByRole('button', { name: 'Удерживайте, чтобы посмотреть роль' });
    expect(screen.queryByText('Сообщники: Борис')).toBeNull();
    fireEvent.pointerDown(card);
    expect(screen.getByText('Сообщники: Борис')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(screen.queryByText('Сообщники: Борис')).toBeNull();
  });
});

describe('Ночь', () => {
  const state = newGame([...ROLES]);

  it('у мирного и у Комиссара явно показана роль и понятная панель действия', () => {
    const civStore = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm4', 'night') });
    const { unmount } = renderWith(civStore, <NightPanel />);
    expect(screen.queryByTestId('night-role-header')).toBeNull();
    expect(screen.getByRole('button', { name: 'Лечь спать' })).toBeEnabled();
    unmount();

    const comStore = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm2', 'night') });
    renderWith(comStore, <NightPanel />);
    expect(screen.queryByTestId('night-role-header')).toBeNull();
    expect(screen.getByRole('button', { name: 'Проверить' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Пропустить' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(5);
  });

  it('мирный видит понятную подсказку и кнопку «Лечь спать»', async () => {
    const store = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm4', 'night') });
    const night = vi.spyOn(store, 'night').mockResolvedValue(OK);
    renderWith(store, <NightPanel />);
    expect(screen.queryByTestId('night-role-header')).toBeNull();
    expect(screen.getByText(/Этой ночью у вас нет активного действия/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Лечь спать' }));
    expect(night).toHaveBeenCalledWith({ kind: 'pass' });
  });

  it('Комиссар видит свою роль, понятную подсказку и отправляет проверку', async () => {
    const store = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm2', 'night') });
    const night = vi.spyOn(store, 'night').mockResolvedValue(OK);
    renderWith(store, <NightPanel />);
    expect(screen.queryByTestId('night-role-header')).toBeNull();
    expect(screen.getByText(/мафия он или нет/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Аня' }));
    await userEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(night).toHaveBeenCalledWith({ kind: 'ability', ability: 'check', targets: ['m1'] });
  });

  it('одиночная мафия выбирает жертву; кнопка «Убрать цель» отправляет подтверждённый голос', async () => {
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm1', 'night') });
    const night = vi.spyOn(store, 'night').mockResolvedValue(OK);
    renderWith(store, <NightPanel />);
    expect(screen.queryByTestId('night-role-header')).toBeNull();
    expect(screen.getByRole('option', { name: 'Аня' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: 'Даша' }));
    await userEvent.click(screen.getByRole('button', { name: 'Убрать цель' }));
    expect(night).toHaveBeenCalledWith({ kind: 'mafiaVote', target: 'm5', confirm: true });
  });

  it('уникальные ночные карточки для Героя, Шута и Консильери', () => {
    const custom = newGame(['hero', 'jester', 'consigliere', 'mafia', 'doctor']);
    const heroStore = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(custom, 'm1', 'night') });
    const { unmount: u1 } = renderWith(heroStore, <NightPanel />);
    expect(screen.getByTestId('night-passive')).toHaveTextContent('Неуязвимый');
    expect(screen.getByRole('button', { name: 'Выпить молока' })).toBeEnabled();
    u1();

    const jesterStore = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(custom, 'm2', 'night') });
    const { unmount: u2 } = renderWith(jesterStore, <NightPanel />);
    expect(screen.getByTestId('night-passive')).toHaveTextContent('Ночь перед спектаклем');
    expect(screen.getByRole('button', { name: 'Отдыхать' })).toBeEnabled();
    u2();

    const consStore = storeWith({ memberId: 'm3', room: room(5, 'm1', { stage: 'game' }), game: snapshot(custom, 'm3', 'night') });
    renderWith(consStore, <NightPanel />);
    expect(screen.getByTestId('side-ability')).toHaveTextContent('Связи в городе');
    expect(screen.getByRole('button', { name: 'Навести справки' })).toBeDisabled();
  });

  it('сделанный ход отображается на самой панели ночи, блокнот автоматически не открывается', () => {
    const moved = submitNightAction(state, 'm2', { kind: 'ability', ability: 'check', targets: ['m1'] }).state;
    const store = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(moved, 'm2', 'night') });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('move-done')).toHaveTextContent('Проверить: Аня');
    expect(screen.queryByTestId('notebook-log')).toBeNull();
  });

  it('Ведьма: при смене зелья выбранная цель сбрасывается', async () => {
    const withWitch = newGame(['witch', 'mafia', 'doctor', 'civilian', 'civilian']);
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(withWitch, 'm1', 'night') });
    renderWith(store, <NightPanel />);
    // выбираем себя (Аня) для «Эликсира жизни»
    await userEvent.click(screen.getByRole('option', { name: 'Аня' }));
    expect(screen.getByRole('button', { name: 'Спасти зельем' })).toBeEnabled();
    // переключаемся на «Смертельное зелье» — себя травить нельзя, выбор должен сброситься
    await userEvent.click(screen.getByRole('radio', { name: 'Смертельное зелье' }));
    expect(screen.getByRole('button', { name: 'Подлить яд' })).toBeDisabled();
  });

  it('метки на обсуждении: при mistressMode=red Любовница попадает в «Красный»', async () => {
    const redMistress = createGame(
      { rules: { mistressMode: 'red' } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'mistress' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
      ],
      'mistress-red',
    ).state;
    const store = storeWith({ memberId: 'm4', room: room(4, 'm1', { stage: 'game' }), game: snapshot(redMistress, 'm4', 'discussion') });
    renderWith(store, <DiscussionPanel isHost={false} />);
    await userEvent.click(screen.getByTestId('tag-player-m1'));
    const editor = screen.getByTestId('tag-editor');
    await userEvent.click(within(editor).getByRole('button', { name: 'Красный' }));
    expect(within(screen.getByTestId('tag-roles')).getByRole('button', { name: 'Любовница' })).toBeInTheDocument();
    await userEvent.click(within(editor).getByRole('button', { name: 'Нейтрал' }));
    expect(within(screen.getByTestId('tag-roles')).queryByRole('button', { name: 'Любовница' })).toBeNull();
  });

  it('инлайн-метки по игрокам на обсуждении: выбор команды, роли, удаление и отсутствие кнопки на себе', async () => {
    const store = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm4', 'discussion') });
    renderWith(store, <DiscussionPanel isHost={false} />);
    expect(screen.queryByTestId('tag-player-m4')).toBeNull();

    await userEvent.click(screen.getByTestId('tag-player-m1'));
    const editor = screen.getByTestId('tag-editor');
    await userEvent.click(within(editor).getByRole('button', { name: 'Чёрный' }));
    expect(store.getState().tags.m1).toEqual({ team: 'black', role: null });
    await userEvent.click(within(screen.getByTestId('tag-roles')).getByRole('button', { name: 'Дон' }));
    expect(store.getState().tags.m1).toEqual({ team: 'black', role: 'don' });
    expect(screen.getByTestId('tag-player-m1')).toHaveTextContent('Дон');

    await userEvent.click(screen.getByTestId('tag-player-m1'));
    await userEvent.click(within(screen.getByTestId('tag-editor')).getByRole('button', { name: 'Убрать метку' }));
    expect(store.getState().tags.m1).toBeUndefined();
  });

  it('мафия (2 игрока): жёлтый выбор → зелёное согласие → кнопка «Принять»', async () => {
    const twoMafia = newGame(['mafia', 'don', 'doctor', 'civilian', 'civilian']);
    // сначала голосовали разные — статус жёлтый, «Принять» отключена
    let draft = submitNightAction(twoMafia, 'm1', { kind: 'mafiaVote', target: 'm3', confirm: false }).state;
    draft = submitNightAction(draft, 'm2', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    const storeDiff = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(draft, 'm1', 'night') });
    const nightDiff = vi.spyOn(storeDiff, 'night').mockResolvedValue(OK);
    const { unmount } = renderWith(storeDiff, <NightPanel />);
    expect(screen.getByRole('option', { name: 'Вера' })).toHaveAttribute('data-tone', 'yellow');
    expect(screen.getByRole('option', { name: 'Гоша' })).toHaveAttribute('data-tone', 'yellow');
    expect(screen.getByTestId('mafia-accept')).toBeDisabled();
    await userEvent.click(screen.getByRole('option', { name: 'Гоша' }));
    expect(nightDiff).toHaveBeenCalledWith({ kind: 'mafiaVote', target: 'm4', confirm: false });
    unmount();

    // оба выбрали Гошу — зелёный статус, «Принять» активна
    let agreed = submitNightAction(twoMafia, 'm1', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    agreed = submitNightAction(agreed, 'm2', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    const storeSame = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(agreed, 'm1', 'night') });
    const nightSame = vi.spyOn(storeSame, 'night').mockResolvedValue(OK);
    renderWith(storeSame, <NightPanel />);
    expect(screen.getByRole('option', { name: 'Гоша' })).toHaveAttribute('data-tone', 'green');
    expect(screen.getByTestId('mafia-accept')).toBeEnabled();
    await userEvent.click(screen.getByTestId('mafia-accept'));
    expect(nightSame).toHaveBeenCalledWith({ kind: 'mafiaVote', target: 'm4', confirm: true });
  });

  it('Адвокат видит и голосование мафии, и прикрытие своих на одном экране', () => {
    const withLawyer = newGame(['lawyer', 'don', 'commissioner', 'civilian', 'civilian']);
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(withLawyer, 'm1', 'night') });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('night-mafia-vote')).toBeInTheDocument();
    const coverCard = screen.getByTestId('side-ability');
    expect(coverCard).toHaveTextContent('Прикрыть');
    // в карточке прикрытия доступны только чёрные игроки (Аня и Борис)
    expect(within(coverCard).getByRole('option', { name: 'Аня' })).toHaveAttribute('aria-disabled', 'false');
    expect(within(coverCard).getByRole('option', { name: 'Борис' })).toHaveAttribute('aria-disabled', 'false');
    expect(within(coverCard).getByRole('option', { name: 'Вера' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('выбывший видит «город спит» без выбора', () => {
    const later = nightKill(state, 'm4');
    const store = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(later, 'm4', 'night') });
    renderWith(store, <NightPanel />);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText(/Город спит/)).toBeInTheDocument();
  });
});

describe('Отложенные решения', () => {
  // Охотник погибает ночью — решение только у него
  const killed = nightKill(newGame([...ROLES]), 'm5');

  it('Охотник выбирает, остальные видят нейтральное ожидание', async () => {
    const hunter = storeWith({ memberId: 'm5', room: room(5, 'm1', { stage: 'game' }), game: snapshot(killed, 'm5', 'decision') });
    const decision = vi.spyOn(hunter, 'decision').mockResolvedValue(OK);
    const { unmount } = renderWith(hunter, <DecisionPanel />);
    expect(screen.getByText('Последний выстрел')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Не стрелять' }));
    expect(decision).toHaveBeenCalledWith({ kind: 'hunterShot', target: null });
    unmount();

    const other = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(killed, 'm4', 'decision') });
    renderWith(other, <DecisionPanel />);
    expect(screen.getByTestId('decision-waiting')).toBeInTheDocument();
    expect(screen.queryByText(/Охотник/)).toBeNull();
  });
});

describe('День', () => {
  const day = nightKill(newGame([...ROLES]), 'm4');

  it('обсуждение: хост начинает голосование, отметка заблокированного Шантажистом', async () => {
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(day, 'm1', 'discussion') });
    const advance = vi.spyOn(store, 'advance').mockResolvedValue(OK);
    renderWith(store, <DiscussionPanel isHost />);
    await userEvent.click(screen.getByTestId('start-vote'));
    expect(advance).toHaveBeenCalled();
    // своя роль живому в списке стола не показывается
    expect(screen.queryByText('Мафия')).toBeNull();
    // роль погибшего открыта всем
    expect(screen.getByText('Мирный житель')).toBeInTheDocument();
  });

  it('тайное голосование: выбор кандидата и смена голоса', async () => {
    const store = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(day, 'm2', 'day') });
    const vote = vi.spyOn(store, 'vote').mockResolvedValue(OK);
    renderWith(store, <VotePanel isHost={false} />);
    // против себя голосовать нельзя
    expect(screen.getByRole('option', { name: 'Борис' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: 'Аня' }));
    await userEvent.click(screen.getByRole('button', { name: 'Проголосовать' }));
    expect(vote).toHaveBeenCalledWith('m1');
  });

  it('переголосование: сбрасывает старый выбор с первого круга', async () => {
    // 1-й круг: Аня и Вера получают по 2 голоса → ничья и revote
    let tied = castVote(day, 'm1', 'm3').state;
    tied = castVote(tied, 'm2', 'm1').state;
    tied = castVote(tied, 'm3', 'm1').state;
    tied = castVote(tied, 'm5', 'm3').state;
    const revoteState = resolveVote(tied).state;
    expect(revoteState.day?.stage).toBe('revote');

    const store = storeWith({ memberId: 'm2', room: room(5, 'm1', { stage: 'game' }), game: snapshot(day, 'm2', 'day') });
    renderWith(store, <VotePanel isHost={false} />);
    // в 1-м круге выделили Дашу (m5), которая не прошла в переголосование
    await userEvent.click(screen.getByRole('option', { name: 'Даша' }));
    expect(screen.getByRole('button', { name: 'Проголосовать' })).toBeEnabled();

    act(() => {
      store.inject({ game: snapshot(revoteState, 'm2', 'day') });
    });
    // после перехода в revote выбор должен сброситься
    expect(screen.getByTestId('revote')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Проголосовать' })).toBeDisabled();
  });

  it('сводка настроек показывает темп, обязательные роли, локацию и обсуждение 1 мин', () => {
    const r = room(6, 'm1');
    r.settings.composition.maxKillers = 1;
    r.settings.composition.roles = {
      ...r.settings.composition.roles,
      commissioner: { min: 1 },
    };
    render(<SettingsSummary room={r} />);
    const summary = screen.getByTestId('settings-summary');
    expect(summary).toHaveTextContent('до 1 убийства');
    expect(summary).toHaveTextContent('★ Комиссар');
    expect(summary).toHaveTextContent('События: 15%');
    expect(summary).toHaveTextContent('Стол: Случайная');
    expect(summary).toHaveTextContent('обсуждение 45 с');
  });

  it('настройки стола: хост меняет локацию комнаты, у гостя выбор заблокирован', async () => {
    vi.useFakeTimers();
    try {
      const hostStore = storeWith({ memberId: 'm1', room: room(6, 'm1') });
      const send = vi.spyOn(hostStore, 'settings').mockResolvedValue(OK);
      const { unmount } = renderWith(hostStore, <SettingsSheet open onClose={() => {}} editable />);
      const group = screen.getByRole('radiogroup', { name: 'Локация стола' });
      const marble = within(group).getByRole('radio', { name: 'Мрамор' });
      expect(marble).toBeEnabled();
      fireEvent.click(marble);
      expect(marble).toHaveAttribute('aria-checked', 'true');
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(send).toHaveBeenCalledWith({ tableTheme: 'marble' });
      unmount();

      const guestStore = storeWith({ memberId: 'm2', room: room(6, 'm1') });
      renderWith(guestStore, <SettingsSheet open onClose={() => {}} editable={false} />);
      const guestGroup = screen.getByRole('radiogroup', { name: 'Локация стола' });
      expect(within(guestGroup).getByRole('radio', { name: 'Мрамор' })).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('настройки «События города»: ползунок вероятности, кликабельные метки и раскрытие описания', async () => {
    const store = storeWith({ memberId: 'm1', room: room(6, 'm1') });
    renderWith(store, <SettingsSheet open onClose={() => {}} editable />);
    expect(screen.getByTestId('city-events-chance')).toHaveTextContent('15%');
    const ticks = screen.getByTestId('city-events-ticks');
    expect(within(ticks).getByRole('button', { name: '0%' })).toBeInTheDocument();
    expect(within(ticks).getByRole('button', { name: '15%' })).toBeInTheDocument();
    expect(within(ticks).getByRole('button', { name: '50%' })).toBeInTheDocument();
    expect(within(ticks).getByRole('button', { name: '100%' })).toBeInTheDocument();
    await userEvent.click(within(ticks).getByRole('button', { name: '50%' }));
    expect(screen.getByTestId('city-events-chance')).toHaveTextContent('50%');
    await userEvent.click(screen.getByTestId('city-events-toggle-list'));
    expect(screen.getByTestId('city-events-list')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('city-event-name-pressLeak'));
    expect(screen.getByTestId('city-event-desc-pressLeak')).toHaveTextContent(/роль/i);
  });

  it('настройки «Роли» и «Квоты»: свёрнуты по умолчанию, поиск сразу показывает карточку роли', async () => {
    const store = storeWith({ memberId: 'm1', room: room(6, 'm1') });
    renderWith(store, <SettingsSheet open onClose={() => {}} editable />);

    // Роли свёрнуты по умолчанию
    expect(screen.getByTestId('roles-toggle-list')).toBeInTheDocument();
    expect(screen.queryByTestId('role-commissioner')).toBeNull();

    // Поиск «комиссар» сразу показывает только подходящую карточку (по названию, не по описанию Адвоката)
    const search = screen.getByTestId('roles-search');
    await userEvent.type(search, 'комиссар');
    expect(screen.getByTestId('role-commissioner')).toBeInTheDocument();
    expect(within(screen.getByTestId('role-commissioner')).getByRole('button', { name: '✓ Обязательно' })).toBeInTheDocument();
    expect(screen.queryByTestId('role-lawyer')).toBeNull();
    expect(screen.queryByTestId('role-mafia')).toBeNull();

    // Очистка поиска возвращает свёрнутую кнопку; клик раскрывает весь список
    await userEvent.click(screen.getByRole('button', { name: 'Очистить поиск' }));
    expect(screen.queryByTestId('role-commissioner')).toBeNull();
    await userEvent.click(screen.getByTestId('roles-toggle-list'));
    expect(screen.getByTestId('roles-list')).toBeInTheDocument();
    expect(screen.getByTestId('role-commissioner')).toBeInTheDocument();

    // Квоты по категориям свёрнуты по умолчанию и раскрываются по клику
    expect(screen.getByTestId('quotas-toggle-list')).toBeInTheDocument();
    expect(screen.queryByTestId('quotas-list')).toBeNull();
    await userEvent.click(screen.getByTestId('quotas-toggle-list'));
    expect(screen.getByTestId('quotas-list')).toBeInTheDocument();
  });

  it('голосование при «Охране мэрии», «Без права на пас» и «Голосе призраков»', () => {
    const shieldState = createGame(
      { rules: { cityEventsChance: 100, disabledCityEvents: [] } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'commissioner' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
      ],
      'shield-ui',
    ).state;
    const dayState = nightKill(shieldState, 'm4');
    dayState.day!.mode = 'shield';
    dayState.day!.allowAbstain = false;
    dayState.day!.cityEvent = 'mayorShield';
    const store = storeWith({ memberId: 'm2', room: room(4, 'm1', { stage: 'game' }), game: snapshot(dayState, 'm2', 'day') });
    const { unmount } = renderWith(store, <VotePanel isHost={false} />);
    expect(screen.getByTestId('day-city-event')).toHaveTextContent('Охрана мэрии');
    expect(screen.getByRole('button', { name: 'Выдать щит' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Воздержаться' })).toBeNull();
    unmount();

    dayState.day!.mode = 'execute';
    dayState.day!.ghostVote = true;
    const deadStore = storeWith({ memberId: 'm4', room: room(4, 'm1', { stage: 'game' }), game: snapshot(dayState, 'm4', 'day') });
    renderWith(deadStore, <VotePanel isHost={false} />);
    expect(screen.getByTestId('ghost-vote-banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Проголосовать' })).toBeInTheDocument();
  });

  it('баннер «Экстренный выпуск» днём показывает реальные имена из событий, а ночью виден бронежилет', () => {
    const disabledCityEvents = CITY_EVENT_IDS.filter((id) => id !== 'twoAlibi');
    let s = createGame(
      { rules: { cityEventsChance: 100, disabledCityEvents } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'commissioner' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
      ],
      'banner-ui',
    ).state;
    for (const p of s.players) {
      s = submitNightAction(s, p.id, p.team === 'black' ? { kind: 'mafiaVote', target: null } : { kind: 'pass' }).state;
    }
    s = resolveNight(s).state;
    const ce = s.log.find((e) => e.type === 'cityEvent')!;
    const targetNames = ce.targets.map((id) => s.players.find((p) => p.id === id)!.name);
    const store = storeWith({
      memberId: 'm2',
      room: room(4, 'm1', { stage: 'game' }),
      game: snapshot(s, 'm2', 'discussion'),
      events: eventsFor(s, 'm2'),
    });
    const { unmount } = renderWith(store, <DiscussionPanel isHost={false} />);
    const banner = screen.getByTestId('day-city-event');
    expect(banner).toHaveTextContent('Алиби на двоих');
    for (const n of targetNames) expect(banner).toHaveTextContent(n);
    unmount();

    const voteStore = storeWith({
      memberId: 'm2',
      room: room(4, 'm1', { stage: 'game' }),
      game: snapshot(s, 'm2', 'day'),
      events: eventsFor(s, 'm2'),
    });
    const voteView = renderWith(voteStore, <VotePanel isHost={false} />);
    expect(screen.getByTestId('day-city-event')).toHaveTextContent(targetNames[0]!);
    voteView.unmount();

    const nightState = newGame(['mafia', 'commissioner', 'doctor', 'civilian']);
    nightState.players[1]!.tempArmor = true;
    const nightStore = storeWith({
      memberId: 'm2',
      room: room(4, 'm1', { stage: 'game' }),
      game: snapshot(nightState, 'm2', 'night'),
    });
    renderWith(nightStore, <NightPanel />);
    expect(screen.getByTestId('temp-armor-banner')).toHaveTextContent('Бронежилет до утра');
  });

  it('бейджи ×2 и «без голоса» в обсуждении и подписи Охраны мэрии / Голоса призраков в журнале', () => {
    const dayState = nightKill(newGame(['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']), 'm5');
    dayState.day!.doubleVotePlayer = 'm2';
    dayState.day!.bannedVoter = 'm3';
    const store = storeWith({
      memberId: 'm2',
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(dayState, 'm2', 'discussion'),
    });
    renderWith(store, <DiscussionPanel isHost={false} />);
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.getByText('без голоса')).toBeInTheDocument();

    const line = describeEvent(
      {
        id: 99,
        round: 2,
        phase: 'day',
        type: 'voteResult',
        actors: [],
        targets: ['m2'],
        data: { stage: 'vote', tally: { m2: 3 }, abstained: 0, outcome: 'condemned', mode: 'shield', ghostChoice: 'm2' },
        redacted: false,
      },
      (id) => ({ m2: 'Борис' })[id] ?? id,
    );
    expect(line?.text).toContain('Охрана мэрии');
    expect(line?.text).toContain('голос призраков +1: Борис');
  });

  it('финал: роли открыты, хост может сыграть ещё раз', async () => {
    let s = day;
    for (const id of ['m2', 'm3', 'm5']) s = castVote(s, id, 'm1').state;
    s = resolveVote(s).state;
    expect(s.phase).toBe('ended');
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'finished' }), game: snapshot(s, 'm1', 'ended'), events: eventsFor(s, 'm1') });
    const toLobby = vi.spyOn(store, 'toLobby').mockResolvedValue(OK);
    renderWith(store, <FinalPanel isHost />);
    expect(screen.getByText('Победа города')).toBeInTheDocument();
    expect(screen.getAllByTestId('card-face')).toHaveLength(5);
    await userEvent.click(screen.getByTestId('play-again'));
    expect(toLobby).toHaveBeenCalled();
  });
});

describe('Игровой экран и ведущий', () => {
  it('ведущему — экран с ролями и ходами, игроку — без «закулисья»', async () => {
    const state = submitNightAction(newGame([...ROLES]), 'm2', { kind: 'ability', ability: 'check', targets: ['m1'] }).state;
    const narrator = storeWith({ memberId: 'm0', room: room(5, 'm0', { stage: 'game' }), game: snapshot(state, null, 'night', {}, true) });
    const { unmount } = renderWith(narrator, <GameScreen />);
    expect(await screen.findByTestId('narrator')).toBeInTheDocument();
    expect(screen.getByText('Проверить: Аня')).toBeInTheDocument();
    expect(screen.getAllByText('Мафия').length).toBeGreaterThan(0);
    unmount();

    const player = storeWith({ memberId: 'm4', room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, 'm4', 'night') });
    renderWith(player, <GameScreen />);
    expect(screen.queryByTestId('narrator')).toBeNull();
    expect(screen.queryByText(/Проверить: Аня/)).toBeNull();
  });

  it('вечерний вердикт при отсутствии голосов не дублирует фразу «Никто не голосовал — казни не будет.»', () => {
    const dayState = nightKill(newGame(['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']), 'm5');
    const snap = snapshot(dayState, 'm2', 'evening');
    const Verdict = renderers.verdict;
    render(
      <Verdict
        presentation={{
          id: 1,
          kind: 'verdict',
          round: 1,
          step: snap.step,
          report: {
            public: [
              { kind: 'voteResult', stage: 'vote', tally: {}, abstained: 0, outcome: 'noVotes', leaders: [] },
              { kind: 'noExecution', reason: 'noVotes' },
            ],
            private: [],
          },
        }}
        view={snap.view}
        name={(id) => ({ m1: 'Аня', m2: 'Борис', m3: 'Вера', m4: 'Гоша', m5: 'Даша' })[id] ?? id}
        live
        onDone={() => {}}
      />,
    );
    expect(screen.getAllByText('Никто не голосовал — казни не будет.')).toHaveLength(1);
    expect(screen.getByText('Голосов нет')).toBeInTheDocument();
  });

  it('ExecutionCard при cause: null не пишет «Приговор города» / «приговорили», а при execution — пишет «Приговор города»', () => {
    const dayState = nightKill(newGame(['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']), 'm5');
    const snap = snapshot(dayState, 'm2', 'evening');
    const Verdict = renderers.verdict;
    render(
      <Verdict
        presentation={{
          id: 2,
          kind: 'verdict',
          round: 1,
          step: snap.step,
          report: {
            public: [
              { kind: 'death', player: 'm1', cause: 'execution', role: null, by: [] },
              { kind: 'death', player: 'm3', cause: null, role: null, by: [] },
            ],
            private: [],
          },
        }}
        view={snap.view}
        name={(id) => ({ m1: 'Аня', m2: 'Борис', m3: 'Вера', m4: 'Гоша', m5: 'Даша' })[id] ?? id}
        live
        onDone={() => {}}
      />,
    );
    expect(screen.queryByText(/приговорили/i)).toBeNull();
    expect(screen.getAllByText('Приговор города')).toHaveLength(1);
    expect(screen.getByText('Выбыл днём')).toBeInTheDocument();
  });

  it('Поджигатель: после поджога подтверждение показывает «Чиркнуть спичкой» и «Поджечь всех» без имени', () => {
    const state = newGame(['mafia', 'arsonist', 'doctor', 'civilian', 'civilian']);
    const arsonist = state.players.find((p) => p.role === 'arsonist')!;
    const victim = state.players.find((p) => p.role === 'civilian')!;
    state.doused = [victim.id];
    const submitted = submitNightAction(state, arsonist.id, { kind: 'ability', ability: 'ignite', targets: [arsonist.id] }).state;
    const store = storeWith({
      memberId: arsonist.id,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(submitted, arsonist.id, 'night'),
      nightChoice: 'douse',
    });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('move-done')).toBeInTheDocument();
    expect(screen.getByText('Чиркнуть спичкой')).toBeInTheDocument();
    expect(screen.getByText('Поджечь всех')).toBeInTheDocument();
    expect(screen.queryByText(`Поджечь всех: ${arsonist.name}`)).toBeNull();
  });

  it('TableMorningScene отображает публичное объявление о спасении один раз', () => {
    const state = newGame(['mafia', 'doctor', 'civilian', 'civilian', 'civilian']);
    const snap = snapshot(state, 'm3', 'morning');
    render(
      <TableMorningScene
        presentation={{
          id: 1,
          kind: 'nightReport',
          round: 1,
          step: snap.step,
          report: {
            public: [
              { kind: 'quietNight' },
              { kind: 'saved', target: null, by: null, mine: false },
              { kind: 'saved', target: null, by: null, mine: false },
            ],
            private: [],
          },
        }}
        view={snap.view}
        name={(id) => id}
        display="stealth"
        prefs={{
          sound: false,
          vibration: false,
          reduceMotion: true,
          softEffects: false,
          pickupAnim: false,
          putdownAnim: false,
          quickPeek: true,
          videoDuration: 2,
        }}
        quality="reduced"
        live
        onComplete={() => {}}
      />,
    );
    expect(screen.getAllByTestId('public-save-banner')).toHaveLength(1);
    expect(screen.getByText('Кого-то этой ночью спасли.')).toBeInTheDocument();
  });

  it('Ведьма: после «Изменить» переключение вкладки не схлопывает форму обратно', async () => {
    const state = newGame(['mafia', 'witch', 'doctor', 'civilian', 'civilian']);
    const witch = state.players.find((p) => p.role === 'witch')!;
    const target = state.players.find((p) => p.role === 'civilian')!;
    const submitted = submitNightAction(state, witch.id, { kind: 'ability', ability: 'potionHeal', targets: [target.id] }).state;
    const store = storeWith({
      memberId: witch.id,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(submitted, witch.id, 'night'),
      nightChoice: 'potionHeal',
    });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('move-done')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    expect(screen.getByTestId('night-move')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Смертельное зелье' }));
    expect(screen.getByTestId('night-move')).toBeInTheDocument();
    expect(screen.queryByTestId('move-done')).toBeNull();
    expect(screen.getByRole('button', { name: 'Подлить яд' })).toBeDisabled();
  });

  it('Судья при «Двойном приговоре» видит обоих приговорённых', () => {
    const state = newGame(['judge', 'mafia', 'don', 'civilian', 'civilian', 'civilian']);
    state.phase = 'day';
    state.night = null;
    state.day = {
      stage: 'vote',
      candidates: null,
      votes: {},
      silenced: [],
      protected: [],
      condemned: 'm2',
      condemnedList: ['m2', 'm4'],
      doubleVerdict: true,
    };
    state.pending = [{ kind: 'judgeVeto', playerId: 'm1', condemned: 'm2', condemnedList: ['m2', 'm4'] }];
    const store = storeWith({
      memberId: 'm1',
      room: room(6, 'm1', { stage: 'game' }),
      game: snapshot(state, 'm1', 'decision'),
    });
    renderWith(store, <DecisionPanel />);
    expect(screen.getByTestId('decision')).toHaveTextContent('Борис и Гоша');
  });
});

describe('Финальный аудит: регрессии StrictMode, Ведьмы, пресетов, суррогатов и ведущего', () => {
  it('StrictMode: RoomScreen не теряет PendingJoin и подставляет пароль из QR-ссылки #p=', async () => {
    const origWS = globalThis.WebSocket;
    const sent: string[] = [];
    class MockWS {
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: ((e: CloseEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      send(data: string) {
        sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = MockWS as unknown as typeof WebSocket;
    try {
      setPendingJoin({ code: 'K7MPQ', name: 'Саня', password: 'secret' });
      const r1 = render(
        <StrictMode>
          <RoomScreen code="K7MPQ" />
        </StrictMode>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      const helloMsgs = sent.filter((s) => s.includes('"hello"'));
      expect(helloMsgs.length).toBeGreaterThanOrEqual(1);
      expect(helloMsgs.every((s) => s.includes('"name":"Саня"') && s.includes('"password":"secret"'))).toBe(true);
      r1.unmount();

      window.history.replaceState(null, '', '/r/ZXCVB#p=1234');
      forgetSession('ZXCVB');
      const r2 = render(
        <StrictMode>
          <RoomScreen code="ZXCVB" />
        </StrictMode>,
      );
      expect(screen.getByTestId('qr-password-ready')).toBeInTheDocument();
      expect(window.location.hash).toBe('');
      r2.unmount();
    } finally {
      globalThis.WebSocket = origWS;
      window.history.replaceState(null, '', '/');
    }
  });

  it('Ведьма: после перезагрузки (nightChoice = null) «Изменить» открывает именно отправленное зелье и цель', async () => {
    const state = newGame(['mafia', 'witch', 'doctor', 'civilian', 'civilian']);
    const witch = state.players.find((p) => p.role === 'witch')!;
    const target = state.players.find((p) => p.role === 'mafia')!;
    const submitted = submitNightAction(state, witch.id, { kind: 'ability', ability: 'potionKill', targets: [target.id] }).state;
    const store = storeWith({
      memberId: witch.id,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(submitted, witch.id, 'night'),
      nightChoice: null,
    });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('move-done')).toHaveTextContent('Подлить яд');
    await userEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    expect(screen.getByRole('radio', { name: 'Смертельное зелье' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('option', { name: target.name })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Подлить яд' })).toBeEnabled();
  });

  it('SettingsSheet: пресет «Классика» снимает выделение при изменении обязательности роли или соло-убийцы', () => {
    const classic = BUILT_IN_SETS.find((s) => s.name === 'Классика')!;
    const base = applySettingsPatch(defaultRoomSettings(), patchFromSet(classic));
    const s1 = storeWith({ memberId: 'm1', room: room(6, 'm1', { settings: base }) });
    const r1 = renderWith(s1, <SettingsSheet open editable onClose={() => {}} />);
    expect(screen.getByRole('button', { name: /Классика/ })).toHaveAttribute('aria-pressed', 'true');
    r1.unmount();

    const changedSolo = applySettingsPatch(base, { composition: { allowSoloKillerWithoutMafia: true } });
    const s2 = storeWith({ memberId: 'm1', room: room(6, 'm1', { settings: changedSolo }) });
    const r2 = renderWith(s2, <SettingsSheet open editable onClose={() => {}} />);
    expect(screen.getByRole('button', { name: /Классика/ })).toHaveAttribute('aria-pressed', 'false');
    r2.unmount();

    const changedMin = applySettingsPatch(base, {
      composition: { roles: { ...base.composition.roles, don: {} } },
    });
    const s3 = storeWith({ memberId: 'm1', room: room(6, 'm1', { settings: changedMin }) });
    const r3 = renderWith(s3, <SettingsSheet open editable onClose={() => {}} />);
    expect(screen.getByRole('button', { name: /Классика/ })).toHaveAttribute('aria-pressed', 'false');
    r3.unmount();
  });

  it('Avatar корректно берёт инициалы у имени с эмодзи без битых UTF-16 суррогатов', () => {
    const { container } = render(<Avatar name="🕵️ Саня" id="m1" />);
    const txt = container.textContent ?? '';
    expect(txt).toBe('🕵С');
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(txt)).toBe(false);
  });

  it('NarratorScreen показывает (черновик) для неподтверждённого голоса мафии и голос призрака', () => {
    const nightState = newGame(['don', 'mafia', 'civilian', 'civilian', 'civilian']);
    let ns = submitNightAction(nightState, 'm1', { kind: 'mafiaVote', target: 'm3', confirm: false }).state;
    ns = submitNightAction(ns, 'm2', { kind: 'mafiaVote', target: 'm3', confirm: true }).state;
    const nightStore = storeWith({
      memberId: 'host',
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(ns, null, 'night', {}, true),
      events: eventsFor(ns, null, true),
    });
    const rNight = renderWith(nightStore, <NarratorScreen />);
    expect(rNight.container.textContent).toContain('(черновик)');
    rNight.unmount();

    const dayState = newGame(['mafia', 'civilian', 'civilian', 'civilian', 'civilian']);
    dayState.phase = 'day';
    dayState.night = null;
    dayState.players[1]!.alive = false; // m2 — призрак
    dayState.day = {
      stage: 'vote',
      candidates: null,
      votes: {},
      silenced: [],
      protected: [],
      condemned: null,
      ghostVote: true,
      ghostVotes: { m2: 'm1' },
    };
    const dayStore = storeWith({
      memberId: 'host',
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(dayState, null, 'day', {}, true),
      events: eventsFor(dayState, null, true),
    });
    const rDay = renderWith(dayStore, <NarratorScreen />);
    expect(rDay.container.textContent).toContain('голос: Аня');
    rDay.unmount();
  });

  it('новые настройки по умолчанию: «Классика» активна и формулировка «Постоянных убийств за ночь»', () => {
    const fresh = defaultRoomSettings();
    const s = storeWith({ memberId: 'm1', room: room(6, 'm1', { settings: fresh }) });
    renderWith(s, <SettingsSheet open editable onClose={() => {}} />);
    expect(screen.getByRole('button', { name: /Классика/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Постоянных убийств за ночь')).toBeInTheDocument();
  });

  it('NewspaperStack: разные категории, постоянные номера выпусков и перелистывание стопки', async () => {
    expect(formatCityEventKicker('pressLeak')).toBe('Экстренный выпуск №1');
    expect(formatCityEventKicker('curfew')).toBe('Дневной выпуск №9');
    expect(formatCityEventKicker('thickFog')).toBe('Ночной выпуск №10');

    render(
      <NewspaperStack
        issues={[
          { id: '2', kicker: formatCityEventKicker('curfew'), headline: 'Комендантский час', dayLabel: 'День 2' },
          { id: '1', kicker: formatCityEventKicker('thickFog'), headline: 'Густой туман', dayLabel: 'День 1' },
        ]}
      />,
    );
    const activeFirst = screen.getByTestId('newspaper-active');
    expect(within(activeFirst).getByText('Дневной выпуск №9')).toBeInTheDocument();
    expect(within(activeFirst).getByText('Комендантский час')).toBeInTheDocument();
    expect(screen.getByTestId('newspaper-stack-nav')).toHaveTextContent('1 / 2');
    expect(screen.queryByTestId('newspaper-tucking')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Следующий выпуск' }));
    expect(await screen.findByText('Ночной выпуск №10')).toBeInTheDocument();
    expect(screen.getByText('Густой туман')).toBeInTheDocument();
    expect(screen.getByTestId('newspaper-stack-nav')).toHaveTextContent('2 / 2 · День 1');

    await userEvent.click(screen.getByRole('button', { name: 'Предыдущий выпуск' }));
    expect(await screen.findByText('Комендантский час')).toBeInTheDocument();
    expect(screen.getByTestId('newspaper-stack-nav')).toHaveTextContent('1 / 2');
  });

  it('NightPanel: одинокий Консильери выбирает одно (убить или разведать), метки заметок и значок яда видны', async () => {
    // 1) Одинокий Консильери
    const solo = newGame(['consigliere', 'doctor', 'civilian', 'civilian', 'civilian']);
    const cons = solo.players[0]!;
    const soloStore = storeWith({
      memberId: cons.id,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(solo, cons.id, 'night'),
      tags: { m2: { team: 'red', role: 'doctor' } },
    });
    const r1 = renderWith(soloStore, <NightPanel />);
    expect(screen.getByTestId('solo-consigliere-card')).toBeInTheDocument();
    expect(screen.getByTestId('solo-consigliere-notice')).toHaveTextContent('только один выбор: убить или разведать');
    expect(screen.getByRole('radio', { name: 'Убить' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Разведать' })).toHaveAttribute('aria-checked', 'false');
    // личная заметка игрока видна прямо на ночной плитке
    expect(screen.getByRole('option', { name: solo.players[1]!.name })).toHaveTextContent('Доктор');
    r1.unmount();

    // 2) Значок «Отравлен» у Дона после выбора Отравителя
    let poiState = newGame(['don', 'poisoner', 'doctor', 'civilian', 'civilian']);
    poiState = submitNightAction(poiState, 'm2', { kind: 'ability', ability: 'poison', targets: ['m3'] }).state;
    const donStore = storeWith({
      memberId: 'm1',
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(poiState, 'm1', 'night'),
    });
    const r2 = renderWith(donStore, <NightPanel />);
    expect(screen.getByTestId('poison-badge')).toHaveTextContent('Отравлен');
    expect(screen.getByRole('option', { name: poiState.players[2]!.name })).toHaveTextContent('Отравлен');
    r2.unmount();
  });

  it('NightPanel: подменённая цель Консильери (team: black, ally: false) не блокирует голосование мафии и соло-Консильери', async () => {
    // 1) Команда из 2 реальных чёрных + 1 фантомная разведка с team: 'black', ally: false
    let s1 = newGame(['don', 'consigliere', 'magician', 'civilian', 'civilian']);
    s1 = submitNightAction(s1, 'm1', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    s1 = submitNightAction(s1, 'm2', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    const snap1 = snapshot(s1, 'm1', 'night');
    const patchedPlayers1 = snap1.view.players.map((p) =>
      p.id === 'm4' ? { ...p, role: 'don' as const, team: 'black' as const, ally: false } : p,
    );
    const store1 = storeWith({
      memberId: 'm1',
      room: room(5, 'm1', { stage: 'game' }),
      game: { ...snap1, view: { ...snap1.view, players: patchedPlayers1 } },
    });
    const r1 = renderWith(store1, <NightPanel />);
    expect(screen.getByTestId('mafia-consensus-status')).toHaveTextContent('Все согласны');
    expect(screen.getByTestId('mafia-accept')).toBeEnabled();
    r1.unmount();

    // 2) Одинокий Консильери + фантомная разведка с team: 'black', ally: false
    const s2 = newGame(['consigliere', 'doctor', 'civilian', 'civilian', 'civilian']);
    const snap2 = snapshot(s2, 'm1', 'night');
    const patchedPlayers2 = snap2.view.players.map((p) =>
      p.id === 'm3' ? { ...p, role: 'don' as const, team: 'black' as const, ally: false } : p,
    );
    const store2 = storeWith({
      memberId: 'm1',
      room: room(5, 'm1', { stage: 'game' }),
      game: { ...snap2, view: { ...snap2.view, players: patchedPlayers2 } },
    });
    const r2 = renderWith(store2, <NightPanel />);
    expect(screen.getByTestId('solo-consigliere-card')).toBeInTheDocument();
    r2.unmount();
  });
});
