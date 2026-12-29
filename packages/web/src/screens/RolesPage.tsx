import { Screen } from '../App';
import { RoleReference } from '../components/RoleReference';
import { TopBar } from '../components/TopBar';
import { t } from '../i18n';
import { canGoBackInApp, navigate } from '../router';

export function RolesPage() {
  return (
    <Screen wide className="safe-bottom">
      <TopBar title={t.home.rules} onBack={() => (canGoBackInApp() ? window.history.back() : navigate('/'))} />
      <div className="pb-8">
        <RoleReference />
      </div>
    </Screen>
  );
}
