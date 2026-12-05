import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTarFile } from "../lib/tar-files";

const TAR_BLOCK_BYTES = 512;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

interface TarEntry {
  path: string;
  size: number;
  mtime: number;
  data: Uint8Array;
}

function readText(block: Uint8Array, offset: number, length: number): string {
  const field = block.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return decoder.decode(end === -1 ? field : field.subarray(0, end));
}

function readOctal(block: Uint8Array, offset: number, length: number): number {
  const text = readText(block, offset, length);
  return text.length > 0 ? parseInt(text, 8) : 0;
}

function readNumber(block: Uint8Array, offset: number, length: number): number {
  if ((block[offset] & 0x80) !== 0) {
    let value = 0;
    for (let index = 1; index < length; index += 1) {
      value = value * 256 + block[offset + index];
    }
    return value;
  }
  return readOctal(block, offset, length);
}

function parseTar(archive: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let sawEndMarker = false;

  while (offset < archive.length) {
    const block = archive.subarray(offset, offset + TAR_BLOCK_BYTES);
    assert.equal(block.length, TAR_BLOCK_BYTES, "truncated tar header");

    if (block.every((byte) => byte === 0)) {
      sawEndMarker = true;
      offset += TAR_BLOCK_BYTES;
      break;
    }

    let checksum = 0;
    for (let index = 0; index < TAR_BLOCK_BYTES; index += 1) {
      checksum += index >= 148 && index < 156 ? 0x20 : block[index];
    }
    assert.equal(checksum, readOctal(block, 148, 8), "invalid header checksum");
    assert.equal(readText(block, 257, 6), "ustar");
    assert.equal(String.fromCharCode(block[156]), "0");

    const name = readText(block, 0, 100);
    const prefix = readText(block, 345, 155);
    const size = readNumber(block, 124, 12);
    const mtime = readNumber(block, 136, 12);
    const dataStart = offset + TAR_BLOCK_BYTES;

    entries.push({
      path: prefix ? `${prefix}/${name}` : name,
      size,
      mtime,
      data: archive.slice(dataStart, dataStart + size),
    });
    offset = dataStart + Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
  }

  assert.equal(sawEndMarker, true, "missing tar end marker");
  for (let index = offset; index < archive.length; index += 1) {
    assert.equal(archive[index], 0, "unexpected bytes after tar end marker");
  }
  return entries;
}

describe("createTarFile", () => {
  it("packs files without compression, dedupes names and pads blocks", async () => {
    const files = [
      new File(["alpha"], "report.txt", {
        type: "text/plain",
        lastModified: 0,
      }),
      new File(["beta"], "report.txt", {
        type: "text/plain",
        lastModified: 1_700_000_123_456,
      }),
      new File(["one"], "README"),
      new File([""], "empty.bin"),
    ];

    const tarFile = createTarFile(files);
    assert.equal(tarFile.type, "application/x-tar");
    assert.match(tarFile.name, /^gcopy-files-\d{8}-\d{6}\.tar$/);

    const archive = new Uint8Array(await tarFile.arrayBuffer());
    assert.equal(tarFile.size, archive.length);
    // One header per file, 512-byte payload padding, and two end blocks.
    assert.equal(archive.length, (files.length + 3 + 2) * TAR_BLOCK_BYTES);

    const entries = parseTar(archive);
    assert.deepEqual(
      entries.map((entry) => entry.path),
      ["report.txt", "report_1.txt", "README", "empty.bin"],
    );
    assert.deepEqual(
      entries.map((entry) => entry.size),
      [5, 4, 3, 0],
    );
    assert.equal(decoder.decode(entries[0].data), "alpha");
    assert.equal(decoder.decode(entries[1].data), "beta");
    assert.equal(decoder.decode(entries[2].data), "one");
    assert.equal(entries[0].mtime, 0);
    assert.equal(entries[1].mtime, 1_700_000_123);
  });

  it("splits long nested paths into ustar prefix and name", async () => {
    const directory = "d".repeat(120);
    const fileName = `${"f".repeat(90)}.txt`;

    const tarFile = createTarFile([
      new File(["nested"], `${directory}/${fileName}`),
    ]);
    const [entry] = parseTar(new Uint8Array(await tarFile.arrayBuffer()));

    assert.equal(entry.path, `${directory}/${fileName}`);
    assert.equal(decoder.decode(entry.data), "nested");
  });

  it("truncates over-long single-component names and keeps them unique", async () => {
    const longStem = "a".repeat(120);
    const tarFile = createTarFile([
      new File(["first"], `${longStem}1.bin`),
      new File(["second"], `${longStem}2.bin`),
    ]);
    const entries = parseTar(new Uint8Array(await tarFile.arrayBuffer()));

    assert.equal(entries.length, 2);
    for (const entry of entries) {
      assert.ok(encoder.encode(entry.path).length <= 100);
      assert.ok(entry.path.endsWith(".bin"));
    }
    assert.notEqual(entries[0].path, entries[1].path);
    assert.equal(decoder.decode(entries[0].data), "first");
    assert.equal(decoder.decode(entries[1].data), "second");
  });

  it("truncates multi-byte names on character boundaries", async () => {
    const tarFile = createTarFile([
      new File(["utf8"], `${"文".repeat(40)}.txt`),
    ]);
    const [entry] = parseTar(new Uint8Array(await tarFile.arrayBuffer()));

    assert.ok(encoder.encode(entry.path).length <= 100);
    assert.equal(entry.path.includes("\uFFFD"), false);
    assert.ok(entry.path.endsWith(".txt"));
    assert.equal(decoder.decode(entry.data), "utf8");
  });

  it("encodes sizes above 8 GiB with GNU base-256", async () => {
    const hugeSize = 8 * 1024 * 1024 * 1024 + 123;
    const file = new File(["x"], "huge.bin");
    // The header is the only meaningful part for this archive; overriding
    // `size` lets the test exercise the base-256 branch without 8 GiB of RAM.
    Object.defineProperty(file, "size", { value: hugeSize });

    const archive = new Uint8Array(await createTarFile([file]).arrayBuffer());
    assert.equal(archive[124], 0x80);
    assert.equal(readNumber(archive, 124, 12), hugeSize);
  });

  it("strips traversal segments from archive paths", async () => {
    const tarFile = createTarFile([
      new File(["secret"], "../../etc/passwd"),
      new File(["nested"], "dir\\sub\\file.txt"),
    ]);
    const entries = parseTar(new Uint8Array(await tarFile.arrayBuffer()));

    assert.deepEqual(
      entries.map((entry) => entry.path),
      ["etc/passwd", "dir/sub/file.txt"],
    );
  });

  it("requires at least one file", () => {
    assert.throws(() => createTarFile([]), /at least one file/);
  });
});
