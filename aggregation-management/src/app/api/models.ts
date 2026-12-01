/** Subsets of the SailPoint API schemas the plugin reads. Unused fields are omitted. */

export type SourceHealthStatus =
  | 'SOURCE_STATE_ERROR_ACCOUNT_FILE_IMPORT'
  | 'SOURCE_STATE_ERROR_CLUSTER'
  | 'SOURCE_STATE_ERROR_SOURCE'
  | 'SOURCE_STATE_ERROR_VA'
  | 'SOURCE_STATE_FAILURE_CLUSTER'
  | 'SOURCE_STATE_FAILURE_SOURCE'
  | 'SOURCE_STATE_HEALTHY'
  | 'SOURCE_STATE_UNCHECKED_CLUSTER'
  | 'SOURCE_STATE_UNCHECKED_CLUSTER_NO_SOURCES'
  | 'SOURCE_STATE_UNCHECKED_SOURCE'
  | 'SOURCE_STATE_UNCHECKED_SOURCE_NO_ACCOUNTS';

export interface Reference {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
}

export interface Source {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly type?: string;
  readonly connectorName?: string;
  /** `direct` or `file`. */
  readonly connectionType?: string;
  readonly authoritative?: boolean;
  readonly healthy?: boolean;
  readonly status?: SourceHealthStatus | string;
  /** When the last health check ran. */
  readonly since?: string;
  readonly cluster?: Reference | null;
  readonly owner?: Reference | null;
  readonly features?: readonly string[];
  readonly modified?: string;
}

export type CompletionStatus = 'SUCCESS' | 'WARNING' | 'ERROR' | 'TERMINATED' | 'TEMPERROR' | 'TEMP_ERROR';

export interface TaskMessage {
  readonly type?: 'INFO' | 'WARN' | 'ERROR';
  readonly key?: string;
  readonly localizedText?: { readonly locale?: string; readonly message?: string } | null;
  readonly parameters?: readonly unknown[];
}

export interface TaskReturn {
  readonly name?: string;
  readonly displayLabel?: string;
  readonly attributeName?: string;
}

export interface TaskStatus {
  readonly id: string;
  readonly type?: string;
  readonly uniqueName?: string;
  readonly description?: string;
  readonly launcher?: string;
  readonly target?: Reference | null;
  readonly created?: string;
  readonly modified?: string | null;
  readonly launched?: string | null;
  readonly completed?: string | null;
  readonly completionStatus?: CompletionStatus | null;
  readonly messages?: readonly TaskMessage[];
  readonly returns?: readonly TaskReturn[];
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly progress?: string | null;
  readonly percentComplete?: number;
  readonly parentName?: string | null;
  readonly taskDefinitionSummary?: {
    readonly uniqueName?: string;
    readonly parentName?: string | null;
    readonly description?: string;
  } | null;
}

/** 202 body of `load-accounts`. */
export interface LoadAccountsResult {
  readonly success?: boolean;
  readonly task: { readonly id: string; readonly name?: string; readonly created?: string };
}

/** 202 body of `load-entitlements`. */
export interface LoadEntitlementsResult {
  readonly id: string;
  readonly uniqueName?: string;
  readonly created?: string;
}

export type AccountAggregationPhase = 'STARTED' | 'ACCOUNTS_COLLECTED' | 'COMPLETED' | 'CANCELLED' | 'RETRIED' | 'TERMINATED' | 'NOT_FOUND';

export interface AccountAggregationStatus {
  readonly start?: string;
  readonly status: AccountAggregationPhase;
  readonly totalAccounts?: number;
  readonly processedAccounts?: number;
  readonly totalAccountsMarkedForDeletion?: number;
  readonly deletedAccounts?: number;
  readonly totalIdentities?: number;
  readonly processedIdentities?: number;
}

export type AggregationKind = 'account' | 'entitlement';

/** `task-status` filter values for the aggregation kinds the plugin starts. */
export const TASK_TYPE_BY_KIND: Readonly<Record<AggregationKind, string>> = {
  account: 'CLOUD_ACCOUNT_AGGREGATION',
  entitlement: 'CLOUD_GROUP_AGGREGATION',
};

/** Schedule types the sources `/schedules` API accepts. */
export type ScheduleType = 'ACCOUNT_AGGREGATION' | 'GROUP_AGGREGATION';

export interface SourceSchedule {
  readonly type: ScheduleType | string;
  readonly cronExpression: string;
}

export interface OrgConfig {
  /** IANA name, e.g. `America/Toronto`. */
  readonly timeZone?: string;
}

export interface ManagedCluster {
  readonly id: string;
  readonly name?: string;
  /** Untyped in the spec. `gmtOffset` (e.g. `-5`) is the zone VA-connected schedules run in. */
  readonly configuration?: Readonly<Record<string, string | number | null>> | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total?: number;
}
