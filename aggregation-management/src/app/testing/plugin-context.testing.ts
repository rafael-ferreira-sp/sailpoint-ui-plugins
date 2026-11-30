import { computed, signal } from '@angular/core';
import type { PluginContext, UserCapabilities } from '@sailpoint/ui-plugin-sdk';

export const NO_CAPABILITIES: UserCapabilities = {
  isOrgAdmin: false,
  isHelpdesk: false,
  isDashboard: false,
  isCertAdmin: false,
  isReportAdmin: false,
  isSourceAdmin: false,
  isSourceSubadmin: false,
  isRoleAdmin: false,
  isRoleSubadmin: false,
  isCloudGovAdmin: false,
  isCloudGovUser: false,
  isSaasManagementAdmin: false,
  isSaasManagementReader: false,
};

export function contextFor(capabilities: Partial<UserCapabilities>): PluginContext {
  return {
    tenant: {
      id: 't1',
      scriptName: 'acme',
      org: 'acme',
      name: 'Acme',
      pod: 'useast1',
      region: 'us-east-1',
      apiUrl: { idn: 'https://acme.api.identitynow.com' },
      products: [],
    },
    user: { id: 'u1', displayName: 'Test User', email: 'test@example.com', capabilities: { ...NO_CAPABILITIES, ...capabilities } },
    page: { route: 'https://acme.identitynow.com/ui/plugin/aggregation-command-center', subPath: '' },
    slot: {},
    pluginConfiguration: { pluginId: 'plugin-1' },
  };
}

/** Stand-in for SailpointPluginService exposing only the signals components read. */
export function pluginStub(capabilities: Partial<UserCapabilities> | null) {
  const context = signal<PluginContext | null>(capabilities ? contextFor(capabilities) : null);
  return {
    context,
    status: signal(capabilities ? 'ready' : 'failed'),
    user: computed(() => context()?.user ?? null),
    tenant: computed(() => context()?.tenant ?? null),
    apiReady: computed(() => capabilities !== null),
    setRoute: () => Promise.resolve(),
    getToken: () => Promise.resolve('token'),
    apiBaseUrl: () => Promise.resolve('https://acme.api.identitynow.com'),
  };
}
