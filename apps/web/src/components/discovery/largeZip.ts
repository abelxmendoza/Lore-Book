/**
 * Large-ZIP member extraction — read a few members out of a huge archive
 * without loading (or even reading) the rest.
 *
 * Why this exists: a ChatGPT data export can be gigabytes, almost all of it
 * generated images/audio. The lore lives in conversations*.json. Loading the
 * whole zip into memory (file.arrayBuffer() / file.text()) freezes or OOMs
 * the tab, so instead this reads the ZIP central directory from the tail of
 * the file via File.slice, then slices out ONLY the matching members and
 * inflates them with the native DecompressionStream. Non-matching members
 * (media, chat.html, user.json, …) are never read at all.
 *
 * No dependencies. Supports stored (0) and deflate (8) members and ZIP64
 * end-of-central-directory records/extras (exports over 4 GiB / 65k files).
 * Anything else (encryption, bzip2/LZMA members, multi-disk archives) fails
 * with a clear, user-actionable error instead of a silent bad parse.
 */

/** Structural subset of Blob/File, so tests can pass a plain Blob. */
export type ZipSource = {
  size: number;
  slice(
    start: number,
    end: number,
  ): { arrayBuffer(): Promise<ArrayBuffer>; stream?: () => ReadableStream<Uint8Array> };
};

export type ZipMember = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  encrypted: boolean;
};

export type ZipProgress = {
  phase: 'directory' | 'extract';
  /** Members matching the predicate (extract phase) or total members. */
  total: number;
  /** Matching members finished so far (extract phase). */
  done: number;
  /** Member currently being extracted, if any. */
  member?: string;
};

const EOCD_SIGNATURE = 0x06054b50;
const EOCD_MIN_SIZE = 22;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const CENTRAL_MIN_SIZE = 46;
const LOCAL_SIGNATURE = 0x04034b50;
const LOCAL_MIN_SIZE = 30;
const ZIP64_EXTRA_ID = 0x0001;
/** EOCD comment is at most 64 KiB; locator + zip64 record sit before it. */
const TAIL_READ_SIZE = 65_536 + EOCD_MIN_SIZE + ZIP64_LOCATOR_SIZE + 56;

function fail(message: string): never {
  throw new Error(message);
}

async function readSlice(source: ZipSource, start: number, end: number): Promise<DataView> {
  const buffer = await source.slice(start, end).arrayBuffer();
  return new DataView(buffer);
}

function toSafeNumber(value: bigint, what: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail(`This zip is too large to read in the browser (${what} exceeds safe limits).`);
  }
  return Number(value);
}

/**
 * Locate the central directory: scan the file tail for the End Of Central
 * Directory record, following the ZIP64 locator when the classic fields are
 * saturated (0xFFFF / 0xFFFFFFFF).
 */
async function locateCentralDirectory(
  source: ZipSource,
): Promise<{ offset: number; size: number; count: number }> {
  if (source.size < EOCD_MIN_SIZE) {
    fail('That file is too small to be a zip archive. Drop the .zip from your ChatGPT export email.');
  }
  const tailStart = Math.max(0, source.size - TAIL_READ_SIZE);
  const tail = await readSlice(source, tailStart, source.size);

  let eocdAt = -1;
  for (let i = tail.byteLength - EOCD_MIN_SIZE; i >= 0; i -= 1) {
    if (tail.getUint32(i, true) !== EOCD_SIGNATURE) continue;
    const commentLength = tail.getUint16(i + 20, true);
    if (i + EOCD_MIN_SIZE + commentLength === tail.byteLength) {
      eocdAt = i;
      break;
    }
  }
  if (eocdAt === -1) {
    fail(
      'Could not find the zip directory in that file — it may be truncated or not a zip. ' +
        'Re-download the export and drop the untouched .zip here.',
    );
  }

  const disk = tail.getUint16(eocdAt + 4, true);
  const cdDisk = tail.getUint16(eocdAt + 6, true);
  if (disk !== 0 || cdDisk !== 0) {
    fail('Multi-disk (split) zip archives are not supported. Drop the single .zip from the export email.');
  }

  let count: number = tail.getUint16(eocdAt + 10, true);
  let size: number = tail.getUint32(eocdAt + 12, true);
  let offset: number = tail.getUint32(eocdAt + 16, true);

  const needsZip64 = count === 0xffff || size === 0xffffffff || offset === 0xffffffff;
  if (needsZip64) {
    const locatorAt = eocdAt - ZIP64_LOCATOR_SIZE;
    if (locatorAt < 0 || tail.getUint32(locatorAt, true) !== ZIP64_LOCATOR_SIGNATURE) {
      fail('This zip uses ZIP64 but its ZIP64 locator is missing — the file may be truncated.');
    }
    const zip64Offset = toSafeNumber(tail.getBigUint64(locatorAt + 8, true), 'directory offset');
    const record = await readSlice(source, zip64Offset, zip64Offset + 56);
    if (record.byteLength < 56 || record.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) {
      fail('This zip uses ZIP64 but its ZIP64 directory record is unreadable — the file may be truncated.');
    }
    count = toSafeNumber(record.getBigUint64(32, true), 'member count');
    size = toSafeNumber(record.getBigUint64(40, true), 'directory size');
    offset = toSafeNumber(record.getBigUint64(48, true), 'directory offset');
  }

  if (offset + size > source.size) {
    fail('That zip directory points past the end of the file — it may be truncated. Re-download the export.');
  }
  return { offset, size, count };
}

/** Parse the central directory. Reads only the directory bytes, no members. */
export async function listZipMembers(source: ZipSource): Promise<ZipMember[]> {
  const { offset, size, count } = await locateCentralDirectory(source);
  const dir = await readSlice(source, offset, offset + size);
  const decoder = new TextDecoder();
  const members: ZipMember[] = [];
  let at = 0;

  while (at + CENTRAL_MIN_SIZE <= dir.byteLength && members.length < count) {
    if (dir.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      fail('That zip directory is corrupted — re-download the export and drop the untouched .zip here.');
    }
    const flags = dir.getUint16(at + 8, true);
    const method = dir.getUint16(at + 10, true);
    let compressedSize: number = dir.getUint32(at + 20, true);
    let uncompressedSize: number = dir.getUint32(at + 24, true);
    const nameLength = dir.getUint16(at + 28, true);
    const extraLength = dir.getUint16(at + 30, true);
    const commentLength = dir.getUint16(at + 32, true);
    let localHeaderOffset: number = dir.getUint32(at + 42, true);
    const nameStart = at + CENTRAL_MIN_SIZE;
    const extraStart = nameStart + nameLength;
    const name = decoder.decode(new Uint8Array(dir.buffer, dir.byteOffset + nameStart, nameLength));

    // ZIP64 extra field: saturated fields are replaced, in order, by
    // uncompressed size, compressed size, local header offset, disk number.
    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      let extraAt = extraStart;
      const extraEnd = extraStart + extraLength;
      while (extraAt + 4 <= extraEnd) {
        const id = dir.getUint16(extraAt, true);
        const length = dir.getUint16(extraAt + 2, true);
        if (id === ZIP64_EXTRA_ID) {
          let fieldAt = extraAt + 4;
          const readField = () => {
            const value = toSafeNumber(dir.getBigUint64(fieldAt, true), `member "${name}"`);
            fieldAt += 8;
            return value;
          };
          if (uncompressedSize === 0xffffffff) uncompressedSize = readField();
          if (compressedSize === 0xffffffff) compressedSize = readField();
          if (localHeaderOffset === 0xffffffff) localHeaderOffset = readField();
          break;
        }
        extraAt += 4 + length;
      }
    }

    members.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      encrypted: (flags & 0x1) !== 0,
    });
    at = extraStart + extraLength + commentLength;
  }
  return members;
}

async function inflateRaw(bytes: ArrayBuffer): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    fail('This browser cannot inflate zip members (no DecompressionStream). Try a current Chrome, Edge, Firefox, or Safari.');
  }
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
  const stream = source.pipeThrough(
    new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Response(stream).text();
}

/** Byte range of a member's compressed data inside the archive. */
async function memberDataRange(
  source: ZipSource,
  member: ZipMember,
): Promise<{ start: number; end: number }> {
  if (member.encrypted) {
    fail(`"${member.name}" in that zip is encrypted — drop the original, unencrypted export .zip.`);
  }
  const header = await readSlice(
    source,
    member.localHeaderOffset,
    member.localHeaderOffset + LOCAL_MIN_SIZE,
  );
  if (header.byteLength < LOCAL_MIN_SIZE || header.getUint32(0, true) !== LOCAL_SIGNATURE) {
    fail(`Could not read "${member.name}" in that zip — the file may be truncated. Re-download the export.`);
  }
  const nameLength = header.getUint16(26, true);
  const extraLength = header.getUint16(28, true);
  const start = member.localHeaderOffset + LOCAL_MIN_SIZE + nameLength + extraLength;
  return { start, end: start + member.compressedSize };
}

/** Extract one member's text. Only this member's bytes are read. */
export async function extractZipMemberText(source: ZipSource, member: ZipMember): Promise<string> {
  const { start, end } = await memberDataRange(source, member);
  const data = await source.slice(start, end).arrayBuffer();

  if (member.method === 0) return new TextDecoder().decode(data);
  if (member.method === 8) return inflateRaw(data);
  return fail(
    `"${member.name}" uses zip compression method ${member.method}, which browsers cannot inflate. ` +
      'Unzip it yourself and drop conversations.json here instead.',
  );
}

/**
 * Stream one member's decompressed bytes in chunks — the multi-GB path.
 * A Google Takeout mailbox member can decompress to many gigabytes; this
 * never materializes it (or its compressed form) in memory. The consumer
 * scans chunk-by-chunk (e.g. headers-only mbox parsing) and discards as it
 * goes, so peak memory is a few chunks regardless of archive size.
 */
export async function streamZipMember(
  source: ZipSource,
  member: ZipMember,
): Promise<ReadableStream<Uint8Array>> {
  const { start, end } = await memberDataRange(source, member);
  const slice = source.slice(start, end);
  // Prefer the native Blob stream; fall back to bounded slice reads so
  // browsers without Blob.stream() still never load the member whole.
  let at = start;
  const compressed: ReadableStream<Uint8Array> =
    typeof slice.stream === 'function'
      ? slice.stream()
      : new ReadableStream<Uint8Array>({
          async pull(controller) {
            const next = Math.min(end, at + 8 * 1024 * 1024);
            if (next <= at) return controller.close();
            controller.enqueue(new Uint8Array(await source.slice(at, next).arrayBuffer()));
            at = next;
          },
        });
  if (member.method === 0) return compressed;
  if (member.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      fail('This browser cannot inflate zip members (no DecompressionStream). Try a current Chrome, Edge, Firefox, or Safari.');
    }
    return compressed.pipeThrough(
      new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>,
    );
  }
  return fail(
    `"${member.name}" uses zip compression method ${member.method}, which browsers cannot inflate. ` +
      'Unzip it yourself and drop the .mbox file here instead.',
  );
}

/** Mailbox members of a Google Takeout / Thunderbird export zip. */
export function isMboxMember(name: string): boolean {
  return /\.mbox$/i.test(name);
}

export type ExtractMembersResult = {
  /** Extracted texts, in central-directory order. */
  texts: string[];
  /** Names of the members that were extracted. */
  extracted: string[];
  /** Total members in the archive (most are skipped unread). */
  totalMembers: number;
  /** Members skipped without reading their bytes. */
  skippedMembers: number;
};

/**
 * Extract only the members matching `predicate`. Every other member —
 * typically gigabytes of media — is skipped without reading its bytes.
 */
export async function extractZipMembers(
  source: ZipSource,
  predicate: (member: ZipMember) => boolean,
  onProgress?: (progress: ZipProgress) => void,
): Promise<ExtractMembersResult> {
  const members = await listZipMembers(source);
  onProgress?.({ phase: 'directory', total: members.length, done: 0 });
  const matching = members.filter(predicate);
  const texts: string[] = [];
  const extracted: string[] = [];
  for (const [index, member] of matching.entries()) {
    onProgress?.({ phase: 'extract', total: matching.length, done: index, member: member.name });
    texts.push(await extractZipMemberText(source, member));
    extracted.push(member.name);
    onProgress?.({ phase: 'extract', total: matching.length, done: index + 1, member: member.name });
  }
  return {
    texts,
    extracted,
    totalMembers: members.length,
    skippedMembers: members.length - matching.length,
  };
}

/** conversations.json / conversations-000.json / nested variants. */
export function isConversationsMember(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  return /^conversations[^/]*\.json$/i.test(base);
}

/**
 * The ChatGPT-export fast path: pull only conversations*.json out of the
 * (potentially multi-GB) export zip, leaving media unread on disk.
 */
export async function extractConversationsFromZip(
  source: ZipSource,
  onProgress?: (progress: ZipProgress) => void,
): Promise<ExtractMembersResult> {
  const result = await extractZipMembers(source, (m) => isConversationsMember(m.name), onProgress);
  if (result.texts.length === 0) {
    fail(
      'No conversations.json found in that zip. Drop the .zip from your ChatGPT export email ' +
        '(Settings → Data controls → Export data), or drop conversations.json directly.',
    );
  }
  return result;
}
