import { describe, expect, it } from 'vitest';

import {
  extractConversationsFromZip,
  isConversationsMember,
  isMboxMember,
  listZipMembers,
  streamZipMember,
  type ZipProgress,
} from './largeZip';

// Synthetic archives only, built byte-by-byte (CRC fields are zero; the
// reader under test does not consult them).
type FixtureMember = { name: string; data: Uint8Array; method: 0 | 8 };

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const stream = source.pipeThrough(
    new CompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function member(name: string, text: string, method: 0 | 8 = 8): Promise<FixtureMember> {
  const raw = new TextEncoder().encode(text);
  return { name, method, data: method === 8 ? await deflateRaw(raw) : raw };
}

function buildZip(members: FixtureMember[], uncompressedSizes: number[], zip64 = false): Blob {
  const chunks: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };

  members.forEach((m, i) => {
    const name = new TextEncoder().encode(m.name);
    const localOffset = offset;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, m.method, true);
    local.setUint32(18, m.data.length, true);
    local.setUint32(22, uncompressedSizes[i], true);
    local.setUint16(26, name.length, true);
    push(new Uint8Array(local.buffer));
    push(name);
    push(m.data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(10, m.method, true);
    central.setUint32(20, m.data.length, true);
    central.setUint32(24, uncompressedSizes[i], true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, localOffset, true);
    centrals.push(new Uint8Array(central.buffer), name);
  });

  const cdOffset = offset;
  const cdSize = centrals.reduce((sum, c) => sum + c.length, 0);
  centrals.forEach(push);

  if (zip64) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true);
    record.setBigUint64(4, BigInt(44), true);
    record.setBigUint64(24, BigInt(members.length), true);
    record.setBigUint64(32, BigInt(members.length), true);
    record.setBigUint64(40, BigInt(cdSize), true);
    record.setBigUint64(48, BigInt(cdOffset), true);
    const zip64Offset = offset;
    push(new Uint8Array(record.buffer));

    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true);
    locator.setBigUint64(8, BigInt(zip64Offset), true);
    locator.setUint32(16, 1, true);
    push(new Uint8Array(locator.buffer));
  }

  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, zip64 ? 0xffff : members.length, true);
  eocd.setUint16(10, zip64 ? 0xffff : members.length, true);
  eocd.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
  eocd.setUint32(16, zip64 ? 0xffffffff : cdOffset, true);
  push(new Uint8Array(eocd.buffer));

  return new Blob(chunks as BlobPart[]);
}

async function fixtureZip(zip64 = false): Promise<Blob> {
  const texts = ['[{"title":"Marcus chat"}]', '[{"title":"Jamie chat"}]', 'not lore', 'PNGDATA'];
  const members = [
    await member('conversations.json', texts[0]),
    await member('media/photo.png', texts[3], 0),
    await member('conversations-001.json', texts[1]),
    await member('user.json', texts[2], 0),
  ];
  const sizes = [texts[0].length, texts[3].length, texts[1].length, texts[2].length];
  return buildZip(members, sizes, zip64);
}

describe('largeZip', () => {
  it('extracts only conversations*.json, skipping media unread, with progress', async () => {
    const progress: ZipProgress[] = [];
    const result = await extractConversationsFromZip(await fixtureZip(), (p) => progress.push(p));
    expect(result.texts).toEqual(['[{"title":"Marcus chat"}]', '[{"title":"Jamie chat"}]']);
    expect(result.extracted).toEqual(['conversations.json', 'conversations-001.json']);
    expect(result.totalMembers).toBe(4);
    expect(result.skippedMembers).toBe(2);
    expect(progress[0]).toEqual({ phase: 'directory', total: 4, done: 0 });
    expect(progress.at(-1)).toMatchObject({ phase: 'extract', total: 2, done: 2 });
  });

  it('reads ZIP64 end-of-central-directory records', async () => {
    const zip = await fixtureZip(true);
    const members = await listZipMembers(zip);
    expect(members.map((m) => m.name)).toContain('conversations-001.json');
    const result = await extractConversationsFromZip(zip);
    expect(result.texts).toHaveLength(2);
  });

  it('fails clearly on non-zip and conversations-free archives', async () => {
    await expect(extractConversationsFromZip(new Blob(['hello world, not a zip at all........']))).rejects.toThrow(/zip/);
    const noChats = buildZip([await member('user.json', '{}', 0)], [2]);
    await expect(extractConversationsFromZip(noChats)).rejects.toThrow(/No conversations\.json/);
  });

  it('streams a mailbox member chunk-by-chunk (deflate and stored)', async () => {
    const mbox = 'From 1@xxx Tue Jun 16 10:00:00 2009\nSubject: Welcome\n\nbody\n';
    for (const method of [8, 0] as const) {
      const zip = buildZip(
        [await member('Takeout/Mail/All mail Including Spam and Trash.mbox', mbox, method), await member('Takeout/Mail/User Settings/Filters.json', '{}', 0)],
        [mbox.length, 2],
      );
      const members = await listZipMembers(zip);
      const mailbox = members.filter((m) => isMboxMember(m.name));
      expect(mailbox).toHaveLength(1);
      const text = await new Response(await streamZipMember(zip, mailbox[0])).text();
      expect(text).toBe(mbox);
    }
    expect(isMboxMember('Takeout/Mail/User Settings/Filters.json')).toBe(false);
  });

  it('matches conversations members at any depth, nothing else', () => {
    expect(isConversationsMember('conversations.json')).toBe(true);
    expect(isConversationsMember('export/conversations-012.json')).toBe(true);
    expect(isConversationsMember('chat.html')).toBe(false);
    expect(isConversationsMember('media/conversations.png')).toBe(false);
  });
});
