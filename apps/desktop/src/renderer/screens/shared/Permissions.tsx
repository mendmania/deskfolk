import type { PolicyRow } from '@deskfolk/core/contracts';
import { Ban, Check, Hand } from 'lucide-react';
import { useT, type Translate } from '../../lib/i18n';
import { useQuery } from '../../lib/query';
import { Loading } from '../../ui/feedback';

function capabilityName(t: Translate, capability: string): string {
  const names: Record<string, string> = {
    'read-selected-document': t('Read documents you selected'),
    'search-approved-knowledge': t('Search your approved sources'),
    'read-client-information': t('Read the current client’s record'),
    'calculate-business-values': t('Calculate totals and differences'),
    'generate-draft': t('Prepare drafts for your review'),
    'create-local-task': t('Keep tasks on this computer'),
    'create-local-reminder': t('Keep reminders on this computer'),
    'generate-local-briefing': t('Build your daily briefing'),
    'propose-memory': t('Suggest something worth remembering'),
    'confirm-memory': t('Keep a lasting fact about a client'),
    'resolve-conflict': t('Decide between conflicting sources'),
    'approve-draft': t('Approve a draft'),
    'copy-approved-draft': t('Copy the exact approved version'),
    'confirm-sent-manually': t('Record that you sent a message'),
    'add-data-source': t('Add a new source'),
    'enable-automation': t('Switch on an automation'),
    'export-document': t('Export a document'),
    'export-backup': t('Create a backup'),
    'send-to-ai-runtime': t('Send the minimum needed text to your AI gateway'),
    'access-external-connector': t('Connect to outside systems'),
    'create-external-draft': t('Create drafts in your mailbox'),
    'open-case-from-claude-app': t('Start a case from a client’s message you give to Claude'),
    'read-client-email': t('Read e-mails from your clients in Gmail'),
    'read-chosen-chats': t('Read the Google Chat conversations you chose'),
    'use-colleague-answer': t('Use what a colleague said in a reply'),
    'send-external-message': t('Send e-mail or messages'),
    'update-external-record': t('Change records in other systems'),
    'delete-files-automatically': t('Delete files automatically'),
    'financial-transaction': t('Make payments or financial transactions'),
    'unrestricted-filesystem': t('Read files you did not choose'),
    'shell-execution': t('Run commands on your computer'),
    'browser-control': t('Control your browser'),
    'bulk-external-communication': t('Contact many people at once'),
    'autonomous-commercial-commitment': t('Make commitments on your behalf'),
  };
  return names[capability] ?? capability;
}

function Group({ title, icon, rows, tone }: { title: string; icon: React.ReactNode; rows: PolicyRow[]; tone: string }) {
  const t = useT();
  return (
    <div>
      <p className={`mb-1 flex items-center gap-1.5 font-semibold ${tone}`}>
        {icon}
        {title}
      </p>
      <ul className="text-sm">
        {rows.map((row) => (
          <li key={row.capability} className="border-b border-line py-1 last:border-0" title={row.reason}>
            {capabilityName(t, row.capability)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Read-only view of the policy the application enforces. It cannot be edited from here or from a profile. */
export function PermissionsOverview() {
  const t = useT();
  const policy = useQuery('policy.describe', {}, []);
  if (!policy.data) return <Loading label={t('Loading')} />;
  const by = (effect: PolicyRow['effect']) => policy.data?.filter((row) => row.effect === effect) ?? [];
  return (
    <div className="grid grid-cols-3 gap-6">
      <Group title={t('Assistants may do this on their own')} icon={<Check className="size-4" />} rows={by('allow')} tone="text-ok" />
      <Group title={t('Only you can do this')} icon={<Hand className="size-4" />} rows={by('require-approval')} tone="text-attention" />
      <Group title={t('Switched off in this version')} icon={<Ban className="size-4" />} rows={by('deny')} tone="text-block" />
    </div>
  );
}
