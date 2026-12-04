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
  /** References to the source's schemas, e.g. `account` and `group`. */
  readonly schemas?: readonly Reference[];
}

export interface SchemaAttribute {
  readonly name?: string;
  readonly isEntitlement?: boolean;
  readonly isGroup?: boolean;
  /** The group schema this attribute's values point to. */
  readonly schema?: Reference | null;
}

export interface SourceSchema {
  readonly id: string;
  readonly name: string;
  readonly nativeObjectType?: string;
  readonly hierarchyAttribute?: string | null;
  readonly features?: readonly string[];
  readonly attributes?: readonly SchemaAttribute[];
}

export interface SourceDatasetResource {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
}

/** A dataset on a source (experimental API). */
export interface SourceDataset {
  /** E.g. `cmdb-servicenow:applications`. */
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly aggregationEnabled?: boolean;
  readonly resources?: readonly SourceDatasetResource[];
}

/** 200 body of the dataset `aggregate` call. */
export interface TaskResultDetails {
  readonly id: string;
  readonly name?: string;
  readonly created?: string;
  readonly completionStatus?: CompletionStatus | null;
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

export type AggregationKind = 'account' | 'entitlement' | 'dataset';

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
