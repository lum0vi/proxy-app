import { describe, expect, it } from 'vitest';
import { settingsList, type Parameter, type Section, type Settings } from './admin-settings';

function item(name: string, group: string): Parameter {
  return {
    name, group, kind: 'text', value: '', description: '', source: 'admin', updatedAt: '',
    envName: group === 'custom' ? 'KSAPI_PARAM_'+name : name, envDefined: false,
  };
}
const settings: Settings = {
  revision: 1,
  items: [item('USD_RUB_RATE', 'pricing'), item('CE_PROVISION_GROUPS', 'providers'), item('SUPPORT_HOURS', 'custom')],
  environment: [
    { name: 'POSTGRES_DB', group: 'database', source: 'env', configured: true, value: 'sample' },
    { name: 'CE_PROVISION_EMAIL', group: 'worker', source: 'worker', configured: null, value: null },
    { name: 'GRAFANA_ADMIN_PASSWORD', group: 'monitoring', source: 'env', configured: true, value: null },
    { name: 'TON_AUTO_APPROVE', group: 'inactive', source: null, configured: false, value: null },
  ],
};

function results(section: Section, query = '', locale: 'ru' | 'en' = 'ru') {
  const { editable, server, count } = settingsList(settings, section, query, locale);
  const names = [...editable, ...server].flatMap(group => group.rows.map(row => row.name));
  expect(names).toHaveLength(count);
  return names;
}

describe('admin parameter list', () => {
  it('displays editable, custom, hidden, unset, unreported and inactive parameters together', () => {
    expect(results('all')).toEqual([...settings.items, ...settings.environment].map(row => row.name));
    expect(results('environment')).toEqual(settings.environment.map(row => row.name));
    expect(results('pricing')).toEqual(['USD_RUB_RATE']);
    expect(results('custom')).toEqual(['SUPPORT_HOURS']);
  });

  it('searches all categories, both languages and custom environment names without searching values', () => {
    expect(results('custom', '  пароль grafana ')).toEqual(['GRAFANA_ADMIN_PASSWORD']);
    expect(results('pricing', 'CE credentials', 'en')).toEqual(['CE_PROVISION_EMAIL']);
    expect(results('pricing', 'ksapi_param_support')).toEqual(['SUPPORT_HOURS']);
    expect(results('environment', 'CE_PROVISION_')).toEqual(['CE_PROVISION_GROUPS', 'CE_PROVISION_EMAIL']);
    expect(results('all', 'sample')).toEqual([]);
  });
});
