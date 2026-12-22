/**
 * Reads an answer as text, and gives up as soon as it grows past `maxBytes`
 * (null). A failure on the way is thrown, for the caller to explain.
 */
export async function readBody(response: Response, maxBytes: number): Promise<string | null> {
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    received += chunk.byteLength;
    if (received > maxBytes) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
