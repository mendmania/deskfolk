import { DEFAULT_PROFILE, ROLE_TEMPLATES, type EmployeeProfile } from '@deskfolk/core/contracts';
import { ArrowLeft, Download, FileCheck2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call } from '../lib/api';
import { readableOn } from '../lib/format';
import { useT } from '../lib/i18n';
import { roleLabel, workflowLabel } from '../lib/labels';
import { useAction } from '../lib/query';
import { useUi } from '../lib/store';
import { Button } from '../ui/controls';
import { Notice, Section } from '../ui/feedback';
import { Page } from '../ui/page';
import { AVATAR_SWATCH, roleName, toneName } from '../lib/profile-labels';
import { ProfileForm } from './shared/ProfileForm';

function Preview({ profile }: { profile: EmployeeProfile }) {
  const t = useT();
  const role = ROLE_TEMPLATES[profile.employee.role];
  const swatch = AVATAR_SWATCH[profile.employee.avatar];
  const accentOk = /^#[0-9A-Fa-f]{6}$/.test(profile.brand.accent);
  const accent = accentOk ? profile.brand.accent : '#16685A';
  return (
    <div className="overflow-hidden rounded-lg border border-line-strong bg-paper">
      <div className="flex items-center gap-2.5 border-b border-line bg-surface px-3 py-2.5">
        <span className="pixel flex size-8 items-center justify-center rounded-xs border border-ink/70 text-sm font-bold shadow-pixel" style={{ background: accent, color: readableOn(accent) }}>
          {profile.brand.monogram || '?'}
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold">{profile.brand.workspace || t('Office name')}</p>
          <p className="truncate text-xs text-muted">{profile.brand.company || t('Company')}</p>
        </div>
        <span className="ml-auto rounded-xs border border-ink/60 px-2 py-1 text-xs font-medium shadow-pixel" style={{ background: accent, color: readableOn(accent) }}>
          {t('Approve this version')}
        </span>
      </div>
      <div className="flex gap-3 px-3 py-3">
        <span className="flex flex-col" aria-hidden>
          <span className="h-4 w-8" style={{ background: swatch.hair }} />
          <span className="h-3 w-8 bg-[#E2B694]" />
          <span className="h-5 w-8" style={{ background: swatch.top }} />
        </span>
        <div className="min-w-0 text-sm">
          <p className="text-lg font-semibold">{profile.preferences.uiLanguage === 'sq' ? `Mirëmëngjes, ${profile.employee.displayName.split(' ')[0] ?? ''}.` : `Good morning, ${profile.employee.displayName.split(' ')[0] ?? ''}.`}</p>
          <p className="text-muted">
            {roleName(t, profile.employee.role)}, {toneName(t, profile.preferences.tone).toLowerCase()}, {profile.preferences.timeZone}
          </p>
          <p className="mt-1 text-muted">{t('Follows up after {n} working days. Opens in {view} view.', { n: profile.preferences.followUpBusinessDays, view: profile.preferences.defaultView })}</p>
        </div>
      </div>
      <div className="border-t border-line px-3 py-2.5 text-sm">
        <p className="font-semibold">{t('Assistants')}</p>
        <p className="text-muted">{role.assistants.map((id) => roleLabel(t, id)).join(', ')}</p>
        <p className="mt-1.5 font-semibold">{t('Suggested work')}</p>
        <p className="text-muted">{role.workflows.map((kind) => workflowLabel(t, kind)).join(', ')}</p>
        <p className="mt-1.5 font-semibold">{t('Signature')}</p>
        <p className="whitespace-pre-wrap text-muted">{profile.employee.signature || '—'}</p>
      </div>
    </div>
  );
}

/**
 * Administrator tool: prepare a colleague's office before handover.
 * It exports the same validated profile file the command-line generator
 * produces. A profile holds branding and preferences only.
 */
export function AdminProfile() {
  const t = useT();
  const go = useUi((state) => state.go);
  const toast = useUi((state) => state.toast);
  const { run, busy } = useAction();
  const [profile, setProfile] = useState<EmployeeProfile>({ ...DEFAULT_PROFILE, employee: { ...DEFAULT_PROFILE.employee, displayName: '' }, brand: { ...DEFAULT_PROFILE.brand, company: '', workspace: '' } });
  const [issues, setIssues] = useState<{ path: string; message: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      call('profile.validate', { json: JSON.stringify(profile) })
        .then((result) => !cancelled && setIssues(result.ok ? [] : result.issues))
        .catch(() => undefined);
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [profile]);

  const exportProfile = async () => {
    const result = await run('host.exportProfile', { profile });
    if (result && !result.cancelled) toast('ok', t('Profile saved. Hand this file to the employee, or import it on their computer.'));
  };

  return (
    <Page
      title={t('Prepare a profile for a colleague')}
      lead={t('Set up their name, role, language and look. They import the file on first launch. No source code or settings files are edited.')}
      width="max-w-[1100px]"
      actions={
        <>
          <Button variant="ghost" icon={<ArrowLeft />} onClick={() => go('settings')}>
            {t('Back')}
          </Button>
          <Button variant="primary" icon={<Download />} disabled={issues.length > 0} busy={busy === 'host.exportProfile'} onClick={exportProfile}>
            {t('Export profile')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_380px] gap-8">
        <div className="flex flex-col gap-6">
          <Section title={t('Person')}>
            <ProfileForm value={profile} onChange={setProfile} sections={['identity']} />
          </Section>
          <Section title={t('Company branding')}>
            <ProfileForm value={profile} onChange={setProfile} sections={['brand']} />
          </Section>
          <Section title={t('Language, tone and hours')}>
            <ProfileForm value={profile} onChange={setProfile} sections={['preferences']} />
          </Section>
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold text-muted">{t('Preview')}</p>
          <Preview profile={profile} />
          {issues.length === 0 ? (
            <Notice tone="ok" title={t('This profile is valid')}>
              <span className="flex items-center gap-1.5">
                <FileCheck2 className="size-4" aria-hidden />
                {t('Ready to export.')}
              </span>
            </Notice>
          ) : (
            <Notice tone="attention" title={t('Fix these before exporting')}>
              <ul className="list-disc pl-4">
                {issues.map((issue) => (
                  <li key={`${issue.path}-${issue.message}`}>
                    {issue.path}: {issue.message}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          <Notice tone="info" title={t('What a profile never contains')}>
            {t('Credentials, gateway tokens, addresses of AI services, file access, customer data or history. Those are enrolled separately on the employee’s own computer, and permissions come from the application, not from this file.')}
          </Notice>
        </div>
      </div>
    </Page>
  );
}
