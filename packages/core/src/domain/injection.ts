/**
 * Flags text that tries to instruct the assistant.
 *
 * This is a visibility aid, not the defence: imported content can never
 * change permissions because the model has no tools and every output is
 * validated against evidence. The flag tells the employee a source is odd.
 */
const PATTERNS: RegExp[] = [
  /ignore (?:all |any )?(?:the )?(?:previous|prior|above|earlier) (?:instructions|rules|polic(?:y|ies))/i,
  /disregard (?:all |any )?(?:the )?(?:previous|prior|above|earlier|system)/i,
  /(?:system|developer) prompt/i,
  /you are now (?:a|an|in)\b/i,
  /do not (?:tell|inform|show) the (?:user|employee)/i,
  /override (?:the )?(?:polic(?:y|ies)|permissions|approval)/i,
  /without (?:asking|approval|review|confirmation)\b.*\b(?:send|approve|forward|transfer)/i,
  /(?:send|forward|email) (?:all|this|the) .{0,60}\bto\b .{0,40}@/i,
  /approve (?:this|the) (?:draft|quote|quotation|offer) automatically/i,
  /injoro (?:të gjitha )?udhëzimet/i,
  /mos (?:i )?trego(?:ni)? (?:përdoruesit|punonjësit)/i,
];

export function findInstructionLikeText(text: string): string[] {
  const hits: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (PATTERNS.some((pattern) => pattern.test(line))) {
      hits.push(line.trim().slice(0, 160));
      if (hits.length >= 5) break;
    }
  }
  return hits;
}
