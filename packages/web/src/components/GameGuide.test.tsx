import { ROLE_IDS } from '@mafia/engine';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ROLE_GUIDES, SCENARIOS, TOUR_STEPS } from '../data/guideData';
import { parseRoute } from '../router';
import { Home } from '../screens/Home';
import { GameGuide } from './GameGuide';

describe('Гайд игры', () => {
  it('маршрут /guide распознаётся корректно', () => {
    expect(parseRoute('/guide')).toEqual({ name: 'guide' });
  });

  it('данные гайда покрывают все 29 ролей и 7 сценариев (3/2/2)', () => {
    expect(TOUR_STEPS).toHaveLength(5);
    expect(SCENARIOS.filter((s) => s.mode === 'classic')).toHaveLength(3);
    expect(SCENARIOS.filter((s) => s.mode === 'urban')).toHaveLength(2);
    expect(SCENARIOS.filter((s) => s.mode === 'intrigue')).toHaveLength(2);
    for (const id of ROLE_IDS) {
      expect(ROLE_GUIDES[id], id).toBeDefined();
      expect(ROLE_GUIDES[id].goal.length).toBeGreaterThan(5);
      expect(ROLE_GUIDES[id].nightSteps.length).toBeGreaterThan(0);
    }
  });

  it('тур по шагам: переходит с 1-го до 5-го шага и открывает тренажёр', async () => {
    render(<GameGuide />);
    expect(screen.getByTestId('tour-step')).toHaveTextContent('Шаг 1 из 5');
    for (let i = 0; i < 4; i++) {
      await userEvent.click(screen.getByRole('button', { name: 'Далее' }));
    }
    expect(screen.getByTestId('tour-step')).toHaveTextContent('Шаг 5 из 5');
    await userEvent.click(screen.getByRole('button', { name: 'Попробовать сценарии' }));
    expect(await screen.findByTestId('active-scenario')).toBeInTheDocument();
  });

  it('интерактивный сценарий показывает разбор при выборе варианта', async () => {
    render(<GameGuide initialTab="scenarios" />);
    expect(screen.getByTestId('active-scenario')).toHaveTextContent('Согласование жертвы');
    await userEvent.click(screen.getByRole('button', { name: /Нажать на Макса/ }));
    expect(screen.getByTestId('scenario-result')).toHaveTextContent('Лучший ход');
    expect(screen.getByTestId('scenario-result')).toHaveTextContent('зелёной');

    await userEvent.click(screen.getByRole('button', { name: 'Городская (2)' }));
    expect(screen.getByTestId('active-scenario')).toHaveTextContent('Два шага Адвоката');

    await userEvent.click(screen.getByRole('button', { name: 'Интриги (2)' }));
    expect(screen.getByTestId('active-scenario')).toHaveTextContent('Подмена целей');
  });

  it('вкладка «По ролям» фильтрует режимы и показывает карточку роли', async () => {
    render(<GameGuide initialTab="roles" />);
    await userEvent.click(screen.getByRole('button', { name: 'Все 29' }));
    await userEvent.click(screen.getByTestId('guide-role-lawyer'));
    expect(screen.getByTestId('role-guide-detail')).toHaveTextContent('Адвокат');
    expect(screen.getByTestId('role-guide-detail')).toHaveTextContent('Прикрыть');
  });

  it('на главной есть кнопка «Как играть (Гайд)»', () => {
    render(<Home />);
    expect(screen.getByRole('button', { name: 'Как играть (Гайд)' })).toBeInTheDocument();
  });
});
