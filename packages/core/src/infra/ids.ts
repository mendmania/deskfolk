import { randomBytes } from 'node:crypto';

/** Short, prefixed, collision-resistant identifiers that stay readable in logs and URLs. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}
