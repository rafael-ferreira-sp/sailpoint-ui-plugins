import type { TaskStatus } from '../api/models';

/** The aggregations the plugin tells apart in task status. */
export type TaskKind = 'account' | 'entitlement' | 'dataset' | 'discovery';

export interface ParentNameMapping {
  /** `taskDefinitionSummary.parentName`, compared case-insensitively. */
  readonly parentName: string;
  readonly kind: TaskKind;
  /** Seen in a real tenant. Unverified names are best guesses to check against `GET /task-status/v1`. */
  readonly verified: boolean;
}

/**
 * The one place that says which task belongs to which aggregation: the name of the
 * task's definition, `taskDefinitionSummary.parentName` (the top-level `parentName` is
 * null in real payloads). Task-status is never filtered by `type` (`QUARTZ` on every
 * aggregation); the plugin reads recent tasks and classifies them with this list.
 */
export const PARENT_NAME_MAPPINGS: readonly ParentNameMapping[] = [
  { parentName: 'Cloud Account Aggregation', kind: 'account', verified: true },
  { parentName: 'Cloud Group Aggregation', kind: 'entitlement', verified: true },
  { parentName: 'Resource Aggregation', kind: 'dataset', verified: true },
  // UNVERIFIED best guesses.
  { parentName: 'Dataset Aggregation', kind: 'dataset', verified: false },
  { parentName: 'Application Discovery', kind: 'discovery', verified: false },
];

const KIND_BY_PARENT_NAME: ReadonlyMap<string, TaskKind> = new Map(PARENT_NAME_MAPPINGS.map((m) => [m.parentName.toLowerCase(), m.kind]));

/**
 * Fallback for tasks with no parentName: `type` values and name keywords, matched against
 * `type`, `uniqueName`, `taskDefinitionSummary.uniqueName` and `parentName`. Never consulted
 * when a parentName is present.
 */
export const FALLBACK_TYPES: Readonly<Record<TaskKind, readonly string[]>> = {
  account: ['CLOUD_ACCOUNT_AGGREGATION'],
  entitlement: ['CLOUD_GROUP_AGGREGATION'],
  dataset: ['MACHINE_IDENTITY_AGGREGATION', 'AI_AGENT_AGGREGATION'],
  discovery: ['SOURCE_APPLICATION_DISCOVERY', 'APPLICATION_DISCOVERY'],
};

export const FALLBACK_KEYWORDS: Readonly<Record<TaskKind, RegExp>> = {
  account: /cloud\s*account\s*aggregation/i,
  entitlement: /cloud\s*group\s*aggregation|entitlement\s*aggregation/i,
  dataset: /dataset|resource|machine[\s_-]*identity|ai[\s_-]*agent/i,
  discovery: /discover/i,
};

const KINDS: readonly TaskKind[] = ['account', 'entitlement', 'discovery', 'dataset'];

function parentNameOf(task: TaskStatus): string {
  return (task.taskDefinitionSummary?.parentName || task.parentName || '').trim();
}

/** A trailing ` - <32 hex>` that the platform appends to the name of a run started by hand. */
const RUN_ID_SUFFIX = /\s+-\s+[0-9a-f]{32}$/i;

/** `uniqueName` without the trailing ` - <32 hex>` run id. */
export function stripRunSuffix(name: string | null | undefined): string {
  return (name ?? '').replace(RUN_ID_SUFFIX, '').trim();
}

/** The run's name carries a run id suffix, which marks a run started by hand. */
export function hasRunSuffix(task: Pick<TaskStatus, 'uniqueName'>): boolean {
  return RUN_ID_SUFFIX.test(task.uniqueName ?? '');
}

function kindOfName(name: string | null | undefined): TaskKind | undefined {
  return name ? KIND_BY_PARENT_NAME.get(name.trim().toLowerCase()) : undefined;
}

/**
 * Which aggregation a task is, or `null` for any other task. The definition name decides:
 * `taskDefinitionSummary.parentName`, then `taskDefinitionSummary.uniqueName`, then the run's
 * `uniqueName` before its first ` - ` (`Resource Aggregation - (azure:foundry)`), each matched
 * exactly against `PARENT_NAME_MAPPINGS`. A task with a parentName none of these match is ignored.
 * Only a task with no parentName at all falls back to `type` tokens and name keywords.
 */
export function classifyTask(task: TaskStatus): TaskKind | null {
  const parentName = parentNameOf(task);
  const byName =
    kindOfName(parentName) ?? kindOfName(task.taskDefinitionSummary?.uniqueName) ?? kindOfName(task.uniqueName?.split(' - ')[0]);
  if (byName || parentName) {
    return byName ?? null;
  }
  const labels = [task.type, task.uniqueName, task.taskDefinitionSummary?.uniqueName].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  const byType = KINDS.find((kind) => labels.some((label) => FALLBACK_TYPES[kind].includes(label)));
  return byType ?? KINDS.find((kind) => labels.some((label) => FALLBACK_KEYWORDS[kind].test(label))) ?? null;
}

/**
 * The resource type of a resource aggregation run: its `uniqueName` without the run id suffix,
 * e.g. `Resource Aggregation - (microsoft:agent365)`.
 */
export function resourceTypeOf(task: TaskStatus): string {
  return stripRunSuffix(task.uniqueName) || task.taskDefinitionSummary?.uniqueName?.trim() || 'Resource Aggregation';
}

/** The part of a resource type in parentheses, e.g. `azure:foundry`, if it has one. */
export function resourceTypeDetail(resourceType: string): string | undefined {
  return /\(([^()]+)\)\s*$/.exec(resourceType)?.[1]?.trim() || undefined;
}

/** `created` in epoch ms, NaN when missing. */
export function createdMs(task: Pick<TaskStatus, 'created'>): number {
  return Date.parse(task.created ?? '');
}

/** A copy sorted by `created`, newest first; tasks without a `created` go last. The API does not return them in order. */
export function newestFirst<T extends Pick<TaskStatus, 'created'>>(tasks: readonly T[]): T[] {
  const at = (task: T) => {
    const ms = createdMs(task);
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  return [...tasks].sort((a, b) => at(b) - at(a));
}
