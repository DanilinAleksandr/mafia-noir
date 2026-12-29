import { Screen } from '../App';
import { GameGuide } from '../components/GameGuide';
import { TopBar } from '../components/TopBar';
import { t } from '../i18n';
import { canGoBackInApp, navigate } from '../router';

export function GuidePage() {
  return (
    <Screen wide className="safe-bottom">
      <TopBar
        title={t.home.guide}
        onBack={() => (canGoBackInApp() ? window.history.back() : navigate('/'))}
      />
      <div className="pb-10">
        <GameGuide />
      </div>
    </Screen>
  );
}
