import { DEFAULT_PROFILE, suggestedMonogram, suggestedSignature, type EmployeeProfile } from '@deskfolk/core/contracts';
import { FileUp, FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Field, TextArea, TextInput } from '../../ui/controls';
import { Notice } from '../../ui/feedback';
import { AvatarPicker, RoleSelect } from '../shared/ProfileForm';

const NOBODY = DEFAULT_PROFILE.employee.displayName;
const NOWHERE = DEFAULT_PROFILE.brand.company;

/** An empty field means that the employee has not said it yet, so the built-in stand-in is never shown as theirs. */
const said = (value: string, standIn: string) => (value === standIn ? '' : value);

/** Who works here. Everything has a working default, so nothing on this page has to be filled in. */
export function AboutYou({ value, onChange, formId, onSubmit }: { value: EmployeeProfile; onChange: (next: EmployeeProfile) => void; formId: string; onSubmit: () => void }) {
  const t = useT();
  const { employee, brand } = value;
  // The signature and the initials follow the name and the company until someone chooses their own.
  const change = (next: EmployeeProfile) => {
    const signature = employee.signature === suggestedSignature(value) ? suggestedSignature(next) : employee.signature;
    const monogram = brand.monogram === suggestedMonogram(brand.company) ? suggestedMonogram(next.brand.company) : brand.monogram;
    onChange({ ...next, brand: { ...next.brand, monogram }, employee: { ...next.employee, signature } });
  };
  return (
    <form
      id={formId}
      className="grid grid-cols-2 gap-x-4 gap-y-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Field label={t('Name')}>
        {(id) => <TextInput id={id} autoFocus value={said(employee.displayName, NOBODY)} maxLength={80} onChange={(event) => change({ ...value, employee: { ...employee, displayName: event.target.value || NOBODY } })} />}
      </Field>
      <Field label={t('Role')}>{(id) => <RoleSelect id={id} value={employee.role} onChange={(role) => onChange({ ...value, employee: { ...employee, role } })} />}</Field>
      <Field label={t('Company')}>
        {(id) => <TextInput id={id} value={said(brand.company, NOWHERE)} maxLength={80} onChange={(event) => change({ ...value, brand: { ...brand, company: event.target.value || NOWHERE } })} />}
      </Field>
      <AvatarPicker value={employee.avatar} onChange={(avatar) => onChange({ ...value, employee: { ...employee, avatar } })} />
      <div className="col-span-2">
        <Field label={t('E-mail signature')} hint={t('Goes under every e-mail reply your assistants write.')}>
          {(id) => <TextArea id={id} rows={3} maxLength={400} value={employee.signature} onChange={(event) => onChange({ ...value, employee: { ...employee, signature: event.target.value } })} />}
        </Field>
      </div>
    </form>
  );
}

function Way({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <p className="text-muted">{text}</p>
      {children}
    </div>
  );
}

/** Other ways in: a sample colleague in the demo, a profile prepared by an administrator, or the demo itself. */
export function OtherWaysIn({ problems, onFile, onSample }: { problems: string[]; onFile: () => void; onSample: (json: string) => void }) {
  const t = useT();
  const { run } = useAction();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const samples = useQuery('demo.profiles', {}, [], { enabled: demo });
  return (
    <div className="mt-6 flex flex-col gap-3 border-t border-line pt-4">
      {demo ? (
        <Way text={t('Or be one of the sample colleagues:')}>
          {samples.data?.map((sample) => (
            <Button key={sample.name} size="sm" icon={<FlaskConical />} onClick={() => onSample(sample.json)}>
              {nameIn(sample.json) ?? sample.name}
            </Button>
          ))}
        </Way>
      ) : null}
      <Way text={t('Did IT give you a profile file? It fills this in for you.')}>
        <Button size="sm" icon={<FileUp />} onClick={onFile}>
          {t('Import my profile')}
        </Button>
      </Way>
      {problems.length > 0 ? (
        <Notice tone="block" title={t('That file cannot be used as a profile')}>
          <ul className="list-disc pl-4">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {demo ? null : (
        <p className="text-muted">
          {t('Just looking?')}{' '}
          <button type="button" className="text-accent underline decoration-accent-line underline-offset-2" onClick={() => run('host.switchMode', { mode: 'demo' })}>
            {t('Open the demo office with fictional data')}
          </button>
        </p>
      )}
    </div>
  );
}

function nameIn(json: string): string | undefined {
  try {
    return (JSON.parse(json) as { employee?: { displayName?: string } }).employee?.displayName;
  } catch {
    return undefined;
  }
}
