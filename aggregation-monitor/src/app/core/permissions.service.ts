import { Injectable, computed, inject, signal } from '@angular/core';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import { API_ENDPOINTS, type EndpointKey, type EndpointRegistry, type UserLevel } from '../api/endpoints';
import { IscApiError } from '../api/isc-api-error';
import { SailpointPluginService } from './sailpoint-plugin.service';

const CAPABILITY_BY_LEVEL: Readonly<Record<UserLevel, keyof UserCapabilities>> = {
  ORG_ADMIN: 'isOrgAdmin',
  HELPDESK: 'isHelpdesk',
  CERT_ADMIN: 'isCertAdmin',
  REPORT_ADMIN: 'isReportAdmin',
  ROLE_ADMIN: 'isRoleAdmin',
  ROLE_SUBADMIN: 'isRoleSubadmin',
  SOURCE_ADMIN: 'isSourceAdmin',
  SOURCE_SUBADMIN: 'isSourceSubadmin',
};

export function hasUserLevel(
  capabilities: UserCapabilities | null | undefined,
  key: string,
  registry: EndpointRegistry = API_ENDPOINTS,
): boolean {
  const definition = registry[key];
  if (!capabilities || !definition) {
    return false;
  }
  return definition.userLevels.some((level) => capabilities[CAPABILITY_BY_LEVEL[level]] === true);
}

/**
 * What the signed-in user may do, so the UI hides what would fail. Starts from
 * the user levels in the endpoint registry, then learns from 403 responses
 * (scoped sub-admins, tenant-specific rights). The server is always authoritative.
 */
@Injectable({ providedIn: 'root' })
export class PermissionsService {
  private readonly plugin = inject(SailpointPluginService);
  private readonly denied = signal<ReadonlySet<string>>(new Set());

  readonly capabilities = computed(() => this.plugin.user()?.capabilities ?? null);

  /**
   * A Source Sub-Admin who is neither Org Admin nor Source Admin. The source list must be
   * asked for `for-subadmin=me` for them, or it answers 403.
   */
  readonly isSourceSubadminOnly = computed(() => {
    const caps = this.capabilities();
    return !!caps?.isSourceSubadmin && !caps.isOrgAdmin && !caps.isSourceAdmin;
  });

  can(key: EndpointKey): boolean {
    return !this.denied().has(key) && hasUserLevel(this.capabilities(), key);
  }

  /** Records a 403 so the related action is hidden for the rest of the session. Returns true if it was one. */
  recordDenied(error: unknown): boolean {
    if (error instanceof IscApiError && error.status === 403) {
      this.denied.update((set) => new Set([...set, error.endpoint]));
      return true;
    }
    return false;
  }
}
