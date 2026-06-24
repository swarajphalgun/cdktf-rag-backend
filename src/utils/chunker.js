/**
 * Splits source files into overlapping chunks suitable for embedding.
 * CDKTF code is structured around construct/resource declarations, so we
 * prefer to split on blank-line boundaries and keep chunks reasonably
 * sized rather than slicing mid-statement.
 */
const TARGET_CHARS = 1600;
const OVERLAP_CHARS = 200;

export function chunkFile(filePath, content) {
  const chunks = [];
  // Split on double newlines (logical blocks), then greedily pack into
  // target-sized windows with a little overlap for context continuity.
  const blocks = content.split(/\n\s*\n/);
  let buffer = '';
  let index = 0;

  const flush = () => {
    if (!buffer.trim()) return;
    chunks.push({
      filePath,
      chunkIndex: index++,
      content: buffer.trim(),
      kind: 'code',
    });
    // carry overlap into the next buffer
    buffer = buffer.slice(Math.max(0, buffer.length - OVERLAP_CHARS));
  };

  for (const block of blocks) {
    if ((buffer + '\n\n' + block).length > TARGET_CHARS && buffer) {
      flush();
    }
    buffer += (buffer ? '\n\n' : '') + block;
  }
  flush();

  return chunks;
}

export function chunkRepo(files) {
  const all = [];
  for (const f of files) all.push(...chunkFile(f.path, f.content));
  return all;
}
