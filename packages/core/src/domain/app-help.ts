import { phrase, type Tr } from '../i18n/index.ts';
import { words } from './words.ts';

export interface HelpAnswer {
  title: string;
  lines: { title: string; detail: string | null }[];
}

const SEND_FOR_ME = [
  words(/\b(?:can|could|will|would|do|does|how|please)\b.{0,40}\bsend\b.{0,40}\be-?mails?\b/i),
  words(/^\s*send\b.{0,30}\be-?mails?\b/i),
  words(/\b(?:a|mund|si)\b.{0,40}\bdërgo\p{L}*\b.{0,40}\be-?mail\p{L}*\b/iu),
];
/** "Can you send me an e-mail with the prices?" is what a client writes, not a question about Deskfolk. */
const TO_THE_CLIENT = words(/\bsend\s+(?:me|us|it to (?:me|us))\b|\b(?:by|via|per|to (?:my|our|this))\s+e-?mail\b|\b(?:ma|më|na)\s+dërgo\p{L}*\b|\b(?:me|përmes|në)\s+e-?mail\p{L}*\b/iu);
/** Only words about the app may follow, so that "How does this work with VAT?" stays a client's question. */
const ABOUT_THE_APP = String.raw`(?:\s+(?:with|the|this|it|app|tool|program|deskfolk|here|now|first|for|me|kjo|këtë|këtu|tani|deskfolk-un|aplikacion\p{L}*|program\p{L}*)){0,4}`;
const OPENERS = [
  'help',
  'ndihmë',
  'what is (?:this|deskfolk)',
  'how (?:does|do) (?:this|it|i|you|deskfolk) (?:work|start|begin|use)',
  'how to (?:use|start)',
  'what (?:can|do|should) (?:you|i|u|deskfolk) do',
  'where do i start',
  'çfarë është',
  'çfarë (?:mund të|duhet të) bë\\p{L}*',
  'si (?:funksionon|përdoret|ta përdor|t[’\']ia filloj)',
  'nga t[’\']ia filloj',
];
const WHAT_IS_THIS = new RegExp(String.raw`^\s*(?:${OPENERS.join('|')})${ABOUT_THE_APP}\s*[?!.]*\s*$`, 'iu');

/** Answers questions about Deskfolk itself, so that asking one never opens a client case. */
export function appHelp(text: string, tr: Tr, gmailConnected: boolean): HelpAnswer | null {
  if (text.length > 160 || text.includes('\n')) return null;
  if (!TO_THE_CLIENT.test(text) && SEND_FOR_ME.some((pattern) => pattern.test(text))) {
    return {
      title: tr('Deskfolk writes the e-mail. You send it.'),
      lines: [
        { title: tr('1. Paste the client’s e-mail in this box'), detail: tr('Your assistants look up the facts and write a reply.') },
        { title: tr('2. Check the reply and approve it'), detail: tr('You can change every word.') },
        gmailConnected
          ? { title: tr('3. Put it in Gmail as a draft and press Send there'), detail: null }
          : { title: tr('3. Copy it, and send it from your own e-mail'), detail: tr('Then click “I sent it”, and Deskfolk reminds you if no answer comes.') },
      ],
    };
  }
  if (WHAT_IS_THIS.test(text)) {
    return {
      title: tr('What you can put in this box'),
      lines: HELP_TOPICS.map((topic) => ({ title: tr(topic.title), detail: tr(topic.detail) })),
    };
  }
  return null;
}

const HELP_TOPICS = [
  { title: phrase('A client’s e-mail'), detail: phrase('You get a reply to check, with every number linked to your files.') },
  { title: phrase('A reminder'), detail: phrase('For example: Remind me to call Lisi Studio on Thursday at 10.') },
  { title: phrase('A question about your work'), detail: phrase('For example: What did I promise this week?') },
  { title: phrase('Meeting notes'), detail: phrase('You get a summary and suggested tasks.') },
];
