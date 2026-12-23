import { AVATAR_IDS, ROLE_IDS, TONES, type AvatarId, type EmployeeProfile, type RoleId } from '@deskfolk/core/contracts';
import { useT } from '../../lib/i18n';
import { AVATAR_SWATCH, roleName, toneName } from '../../lib/profile-labels';
import { Field, Select, TextArea, TextInput } from '../../ui/controls';

type Section = 'identity' | 'brand' | 'preferences';

export function RoleSelect({ id, value, onChange }: { id: string; value: RoleId; onChange: (role: RoleId) => void }) {
  const t = useT();
  return (
    <Select id={id} value={value} onChange={(event) => onChange(event.target.value as RoleId)}>
      {ROLE_IDS.map((role) => (
        <option key={role} value={role}>
          {roleName(t, role)}
        </option>
      ))}
    </Select>
  );
}

export function AvatarPicker({ value, onChange }: { value: AvatarId; onChange: (avatar: AvatarId) => void }) {
  const t = useT();
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{t('Your character')}</p>
      <div role="radiogroup" aria-label={t('Your character')} className="flex gap-2">
        {AVATAR_IDS.map((avatar) => (
          <button
            key={avatar}
            type="button"
            role="radio"
            aria-checked={value === avatar}
            onClick={() => onChange(avatar)}
            className={`flex h-9 items-center gap-2 rounded-sm border px-2.5 ${value === avatar ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface hover:bg-sunken'}`}
          >
            <span className="flex flex-col" aria-hidden>
              <span className="h-2 w-4" style={{ background: AVATAR_SWATCH[avatar].hair }} />
              <span className="h-1.5 w-4 bg-[#E2B694]" />
              <span className="h-2.5 w-4" style={{ background: AVATAR_SWATCH[avatar].top }} />
            </span>
            <span className="pixel capitalize">{avatar}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Edits an employee profile. The same form serves the employee's own
 * settings and the administrator's profile generator; it can only express
 * branding and preferences, never permissions.
 */
export function ProfileForm({ value, onChange, sections = ['identity', 'brand', 'preferences'] }: { value: EmployeeProfile; onChange: (next: EmployeeProfile) => void; sections?: Section[] }) {
  const t = useT();
  const set = <K extends keyof EmployeeProfile>(group: K, patch: Partial<EmployeeProfile[K]>) => onChange({ ...value, [group]: { ...(value[group] as object), ...patch } });
  return (
    <div className="flex flex-col gap-5">
      {sections.includes('identity') ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Field label={t('Name')}>{(id) => <TextInput id={id} value={value.employee.displayName} maxLength={80} onChange={(event) => set('employee', { displayName: event.target.value })} />}</Field>
          <Field label={t('Role')} hint={t('Sets suggested workflows and defaults. It does not grant permissions.')}>
            {(id) => <RoleSelect id={id} value={value.employee.role} onChange={(role) => set('employee', { role })} />}
          </Field>
          <div className="col-span-2">
            <Field label={t('E-mail signature')}>
              {(id) => <TextArea id={id} rows={3} maxLength={400} value={value.employee.signature} onChange={(event) => set('employee', { signature: event.target.value })} />}
            </Field>
          </div>
          <div className="col-span-2">
            <AvatarPicker value={value.employee.avatar} onChange={(avatar) => set('employee', { avatar })} />
          </div>
        </div>
      ) : null}

      {sections.includes('brand') ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Field label={t('Company')}>{(id) => <TextInput id={id} value={value.brand.company} maxLength={80} onChange={(event) => set('brand', { company: event.target.value })} />}</Field>
          <Field label={t('Office name')}>{(id) => <TextInput id={id} value={value.brand.workspace} maxLength={80} onChange={(event) => set('brand', { workspace: event.target.value })} />}</Field>
          <Field label={t('Monogram')} hint={t('One to three capital letters.')}>
            {(id) => <TextInput id={id} value={value.brand.monogram} maxLength={3} onChange={(event) => set('brand', { monogram: event.target.value.toUpperCase() })} />}
          </Field>
          <Field label={t('Accent colour')}>
            {(id) => (
              <div className="flex items-center gap-2">
                <input id={id} type="color" value={value.brand.accent} onChange={(event) => set('brand', { accent: event.target.value.toUpperCase() })} className="h-9 w-12 rounded-sm border border-line-strong bg-surface p-0.5" />
                <TextInput value={value.brand.accent} maxLength={7} onChange={(event) => set('brand', { accent: event.target.value })} aria-label={t('Accent colour as hex')} className="w-28 font-mono" />
              </div>
            )}
          </Field>
        </div>
      ) : null}

      {sections.includes('preferences') ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Field label={t('Interface language')}>
            {(id) => (
              <Select id={id} value={value.preferences.uiLanguage} onChange={(event) => set('preferences', { uiLanguage: event.target.value as 'en' | 'sq' })}>
                <option value="en">English</option>
                <option value="sq">Shqip</option>
              </Select>
            )}
          </Field>
          <Field label={t('Language of replies')}>
            {(id) => (
              <Select id={id} value={value.preferences.replyLanguage} onChange={(event) => set('preferences', { replyLanguage: event.target.value as 'en' | 'sq' | 'match-client' })}>
                <option value="match-client">{t('Match the client’s message')}</option>
                <option value="en">English</option>
                <option value="sq">Shqip</option>
              </Select>
            )}
          </Field>
          <Field label={t('Writing tone')}>
            {(id) => (
              <Select id={id} value={value.preferences.tone} onChange={(event) => set('preferences', { tone: event.target.value as EmployeeProfile['preferences']['tone'] })}>
                {TONES.map((tone) => (
                  <option key={tone} value={tone}>
                    {toneName(t, tone)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('Follow up after')} hint={t('Working days after you confirm a message was sent.')}>
            {(id) => <TextInput id={id} type="number" min={1} max={30} value={value.preferences.followUpBusinessDays} onChange={(event) => set('preferences', { followUpBusinessDays: Math.max(1, Math.min(30, Number(event.target.value) || 1)) })} />}
          </Field>
          <Field label={t('Time zone')} hint={t('For example Europe/Belgrade.')}>
            {(id) => <TextInput id={id} value={value.preferences.timeZone} onChange={(event) => set('preferences', { timeZone: event.target.value })} />}
          </Field>
          <Field label={t('Morning briefing at')}>
            {(id) => <TextInput id={id} type="time" value={value.preferences.morningBriefLocal} onChange={(event) => event.target.value && set('preferences', { morningBriefLocal: event.target.value })} />}
          </Field>
          <Field label={t('Working day starts')}>
            {(id) => <TextInput id={id} type="time" value={value.preferences.workdayStart ?? '09:00'} onChange={(event) => event.target.value && set('preferences', { workdayStart: event.target.value })} />}
          </Field>
          <Field label={t('Working day ends')}>
            {(id) => <TextInput id={id} type="time" value={value.preferences.workdayEnd ?? '17:00'} onChange={(event) => event.target.value && set('preferences', { workdayEnd: event.target.value })} />}
          </Field>
          <Field label={t('Opens in')}>
            {(id) => (
              <Select id={id} value={value.preferences.defaultView} onChange={(event) => set('preferences', { defaultView: event.target.value as 'office' | 'queue' })}>
                <option value="office">{t('Office view')}</option>
                <option value="queue">{t('Queue view')}</option>
              </Select>
            )}
          </Field>
        </div>
      ) : null}
    </div>
  );
}
