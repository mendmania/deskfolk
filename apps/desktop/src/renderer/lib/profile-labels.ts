import type { AvatarId, EmployeeProfile } from '@deskfolk/core/contracts';
import type { Translate } from './i18n';

/** Hair and top colours of the four character presets, for small previews outside the office scene. */
export const AVATAR_SWATCH: Record<AvatarId, { hair: string; top: string }> = {
  cedar: { hair: '#5A3B26', top: '#2F6B55' },
  iris: { hair: '#2C2440', top: '#6A4C8C' },
  sky: { hair: '#C9A45C', top: '#3E78A8' },
  coral: { hair: '#7A2E22', top: '#C9654B' },
};

export function roleName(t: Translate, role: EmployeeProfile['employee']['role']): string {
  const names = { 'b2b-sales': t('B2B sales'), operations: t('Operations'), 'account-management': t('Account management'), general: t('General') };
  return names[role];
}

export function toneName(t: Translate, tone: EmployeeProfile['preferences']['tone']): string {
  const names = { concise: t('Concise'), formal: t('Formal'), warm: t('Warm') };
  return names[tone];
}
