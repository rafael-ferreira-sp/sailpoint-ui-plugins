import { TestBed } from '@angular/core/testing';

import { IscApiError } from '../api/isc-api-error';
import { NO_CAPABILITIES, pluginStub } from '../testing/plugin-context.testing';
import { PermissionsService, hasUserLevel } from './permissions.service';
import { SailpointPluginService } from './sailpoint-plugin.service';

function forUser(capabilities: Parameters<typeof pluginStub>[0]): PermissionsService {
  TestBed.configureTestingModule({ providers: [{ provide: SailpointPluginService, useValue: pluginStub(capabilities) }] });
  return TestBed.inject(PermissionsService);
}

const denied = (endpoint: string, status = 403) => new IscApiError({ status, endpoint, method: 'POST', url: '/x', body: null });

describe('hasUserLevel', () => {
  it('maps registry user levels to SDK capabilities', () => {
    expect(hasUserLevel({ ...NO_CAPABILITIES, isSourceSubadmin: true }, 'startAccountAggregation')).toBe(true);
    expect(hasUserLevel({ ...NO_CAPABILITIES, isHelpdesk: true }, 'startAccountAggregation')).toBe(false);
    expect(hasUserLevel({ ...NO_CAPABILITIES, isHelpdesk: true }, 'listTaskStatus')).toBe(true);
    expect(hasUserLevel({ ...NO_CAPABILITIES, isRoleSubadmin: true }, 'listSources')).toBe(true);
    expect(hasUserLevel(null, 'listSources')).toBe(false);
    expect(hasUserLevel(NO_CAPABILITIES, 'unknownEndpoint')).toBe(false);
  });
});

describe('PermissionsService', () => {
  it('grants an org admin everything', () => {
    const permissions = forUser({ isOrgAdmin: true });
    expect(permissions.can('listSources')).toBe(true);
    expect(permissions.can('startEntitlementAggregation')).toBe(true);
    expect(permissions.can('listSourceSchedules')).toBe(true);
  });

  it('degrades a help desk user to task visibility only', () => {
    const permissions = forUser({ isHelpdesk: true });
    expect(permissions.can('listSources')).toBe(false);
    expect(permissions.can('startAccountAggregation')).toBe(false);
    expect(permissions.can('listTaskStatus')).toBe(true);
    expect(permissions.can('listSourceSchedules')).toBe(false);
  });

  it('lets a role sub-admin read sources without triggering aggregations', () => {
    const permissions = forUser({ isRoleSubadmin: true });
    expect(permissions.can('listSources')).toBe(true);
    expect(permissions.can('startAccountAggregation')).toBe(false);
  });

  it('lets source managers read schemas and datasets and run dataset aggregations', () => {
    for (const capabilities of [{ isOrgAdmin: true }, { isSourceAdmin: true }, { isSourceSubadmin: true }]) {
      const permissions = forUser(capabilities);
      expect(permissions.can('listSourceSchemas')).toBe(true);
      expect(permissions.can('listSourceDatasets')).toBe(true);
      expect(permissions.can('startDatasetAggregation')).toBe(true);
      TestBed.resetTestingModule();
    }
    expect(forUser({ isRoleSubadmin: true }).can('listSourceDatasets')).toBe(false);
  });

  it('flags a Source Sub-Admin who is not also an admin', () => {
    expect(forUser({ isSourceSubadmin: true }).isSourceSubadminOnly()).toBe(true);
    TestBed.resetTestingModule();
    expect(forUser({ isSourceSubadmin: true, isSourceAdmin: true }).isSourceSubadminOnly()).toBe(false);
    TestBed.resetTestingModule();
    expect(forUser({ isSourceSubadmin: true, isOrgAdmin: true }).isSourceSubadminOnly()).toBe(false);
    TestBed.resetTestingModule();
    expect(forUser({ isOrgAdmin: true }).isSourceSubadminOnly()).toBe(false);
  });

  it('allows nothing without a handshake context', () => {
    const permissions = forUser(null);
    expect(permissions.can('listSources')).toBe(false);
    expect(permissions.can('listTaskStatus')).toBe(false);
  });

  it('learns from 403 responses and ignores other errors', () => {
    const permissions = forUser({ isSourceAdmin: true });
    expect(permissions.can('startEntitlementAggregation')).toBe(true);

    expect(permissions.recordDenied(denied('startEntitlementAggregation', 500))).toBe(false);
    expect(permissions.recordDenied(new Error('boom'))).toBe(false);
    expect(permissions.can('startEntitlementAggregation')).toBe(true);

    expect(permissions.recordDenied(denied('startEntitlementAggregation'))).toBe(true);
    expect(permissions.can('startEntitlementAggregation')).toBe(false);
    expect(permissions.can('startAccountAggregation')).toBe(true);
  });
});
