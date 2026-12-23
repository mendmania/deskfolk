import type { Briefing } from '@deskfolk/core/contracts';
import type { Translate } from './i18n';

export function sectionTitle(t: Translate, id: Briefing['sections'][number]['id']): string {
  const titles = { high: t('Needs you first'), inbox: t('Client messages'), review: t('Replies to check or send'), followups: t('Follow-ups'), tasks: t('Tasks and open questions'), data: t('Lists to update'), waiting: t('Waiting on clients') };
  return titles[id];
}

/** Builds the briefing sentences from real counts, in the interface language. */
export function headlineOf(t: Translate, briefing: Briefing, waitingForClaude: number): string[] {
  const count = (id: Briefing['sections'][number]['id']) => briefing.sections.find((s) => s.id === id)?.items ?? [];
  const lines: string[] = [];
  const mail = count('inbox').length;
  const review = count('review').filter((i) => i.kind === 'review').length;
  const send = count('review').filter((i) => i.kind === 'send').length;
  const follow = count('followups').length;
  const conflicts = count('high').filter((i) => i.kind === 'conflict').length;
  const overdue = [...count('high'), ...count('followups'), ...count('tasks')].filter((i) => i.kind === 'overdue').length;
  const info = count('tasks').filter((i) => i.kind === 'blocked').length;
  const data = count('data').length;
  const waiting = count('waiting').length;
  if (mail === 1) lines.push(t('One client message needs an answer.'));
  else if (mail > 1) lines.push(t('{n} client messages need an answer.', { n: mail }));
  if (review === 1) lines.push(t('One reply is ready for your review.'));
  else if (review > 1) lines.push(t('{n} replies are ready for your review.', { n: review }));
  if (send === 1) lines.push(t('One approved reply is waiting for you to send it.'));
  else if (send > 1) lines.push(t('{n} approved replies are waiting for you to send them.', { n: send }));
  if (follow === 1) lines.push(t('One follow-up is due today.'));
  else if (follow > 1) lines.push(t('{n} follow-ups are due today.', { n: follow }));
  if (conflicts === 1) lines.push(t('One case needs a decision from you.'));
  else if (conflicts > 1) lines.push(t('{n} cases need a decision from you.', { n: conflicts }));
  if (overdue > 0) lines.push(t('{n} overdue.', { n: overdue }));
  if (info === 1) lines.push(t('One case is waiting for information.'));
  else if (info > 1) lines.push(t('{n} cases are waiting for information.', { n: info }));
  if (data === 1) lines.push(t('One list needs a newer copy.'));
  else if (data > 1) lines.push(t('{n} lists need a newer copy.', { n: data }));
  if (waiting === 1) lines.push(t('One client has yet to reply.'));
  else if (waiting > 1) lines.push(t('{n} clients have yet to reply.', { n: waiting }));
  if (lines.length === 0 && waitingForClaude === 0) lines.push(t('Nothing needs you right now.'));
  return lines;
}

export function greetingOf(t: Translate, briefing: Briefing): string {
  const name = briefing.greetingName;
  if (!name) return briefing.partOfDay === 'morning' ? t('Good morning.') : briefing.partOfDay === 'afternoon' ? t('Good afternoon.') : t('Good evening.');
  if (briefing.partOfDay === 'morning') return t('Good morning, {name}.', { name });
  if (briefing.partOfDay === 'afternoon') return t('Good afternoon, {name}.', { name });
  return t('Good evening, {name}.', { name });
}
