export interface PageState {
  /** Offset of the first item of the page just loaded. */
  readonly first: number;
  readonly pageSize: number;
  /** Items the server returned for this page. */
  readonly itemCount: number;
  /** `X-Total-Count`, when the browser could read it. */
  readonly serverTotal?: number;
  /** Total already proven by an earlier short or empty page. */
  readonly knownEnd?: number | null;
}

/**
 * Record count for the paginator. Trusts the server total when it is readable.
 * Otherwise a full page means more may follow, so it reports one extra record to
 * keep "next" enabled; a short page proves where the list ends.
 */
export function resolveTotal({ first, pageSize, itemCount, serverTotal, knownEnd }: PageState): number {
  if (serverTotal !== undefined) {
    return serverTotal;
  }
  if (itemCount < pageSize) {
    return first + itemCount;
  }
  const pageEnd = first + itemCount;
  return knownEnd != null && pageEnd <= knownEnd ? knownEnd : pageEnd + 1;
}

/** Start offset of the page before `first`. */
export function previousPageStart(first: number, pageSize: number): number {
  return Math.max(0, first - pageSize);
}
