/**
 * Builders for the ISC `filters` query syntax
 * (https://developer.sailpoint.com/docs/api/standard-collection-parameters#filtering-results).
 * Values are always quoted and escaped, so user input cannot change the expression.
 */

export function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export const eq = (field: string, value: string): string => `${field} eq ${quote(value)}`;

export const ne = (field: string, value: string): string => `${field} ne ${quote(value)}`;

export const co = (field: string, value: string): string => `${field} co ${quote(value)}`;

export const isNull = (field: string): string => `${field} isnull`;

export function inList(field: string, values: readonly string[]): string {
  if (values.length === 0) {
    throw new Error(`inList("${field}") needs at least one value`);
  }
  return `${field} in (${values.map(quote).join(',')})`;
}

export function and(...clauses: readonly (string | false | null | undefined)[]): string | undefined {
  const parts = clauses.filter((c): c is string => typeof c === 'string' && c.length > 0);
  if (parts.length === 0) {
    return undefined;
  }
  return parts.length === 1 ? parts[0] : parts.map((p) => (p.includes(' or ') ? `(${p})` : p)).join(' and ');
}
