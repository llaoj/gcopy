import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildStreamDownloadUrl,
  deleteStreamClipboard,
  pushStreamChunks,
  registerStreamClipboard,
} from "../lib/stream-upload";
import { createTarFile } from "../lib/tar-files";

describe("stream-upload", () => {
  it("registers stream metadata strictly in HTTP headers with empty body", async () => {
    let capturedInit: RequestInit | undefined;
    const mockFetch = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      capturedInit = init;
      return new Response(null, {
        status: 200,
        headers: { "X-Index": "1796050000123" },
      });
    }) as typeof fetch;

    const result = await registerStreamClipboard({
      fileName: "测试 video.mp4",
      fileSize: 524288000,
      mimeType: "video/mp4",
      headers: { Authorization: "Bearer G8K2P9X4" },
      fetchImpl: mockFetch,
    });

    assert.deepEqual(result, { status: 200, index: 1796050000123 });
    assert.equal(capturedInit?.method, "POST");
    assert.equal(capturedInit?.body, undefined);
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers["X-Stream"], "true");
    assert.equal(headers["X-FileSize"], "524288000");
    assert.equal(headers["X-FileName"], encodeURIComponent("测试 video.mp4"));
    assert.equal(headers["Content-Type"], "video/mp4");
  });

  it("streams chunks sequentially, recovers on 409 offset jump, and retries 5xx", async () => {
    const payload = new Uint8Array(100);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i;
    const blob = new Blob([payload]);

    const receivedChunks: { offset: number; bytes: Uint8Array }[] = [];
    let callCount = 0;

    const mockFetch = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      callCount += 1;
      const headers = init?.headers as Record<string, string>;
      const offset = Number(headers["X-Offset"]);
      const bytes = new Uint8Array(await (init?.body as Blob).arrayBuffer());

      // Simulate transient 502 on 2nd call
      if (callCount === 2) {
        return new Response(null, { status: 502 });
      }
      // Simulate Range jump to offset 70 on 3rd call
      if (callCount === 3) {
        return new Response(null, {
          status: 409,
          headers: { "X-Offset": "70" },
        });
      }

      receivedChunks.push({ offset, bytes });
      return new Response(null, {
        status: 200,
        headers: { "X-Offset": String(offset + bytes.byteLength) },
      });
    }) as typeof fetch;

    const progresses: number[] = [];
    let retries = 0;
    const controller = new AbortController();

    const res = await pushStreamChunks({
      blob,
      index: 12345,
      startOffset: 0,
      chunkSize: 40,
      headers: { Authorization: "Bearer G8K2P9X4" },
      signal: controller.signal,
      retryBaseDelayMs: 5,
      onProgress: (pct) => progresses.push(pct),
      onRetry: () => {
        retries += 1;
      },
      fetchImpl: mockFetch,
    });

    assert.deepEqual(res, { outcome: "completed" });
    assert.equal(retries, 1);
    assert.deepEqual(
      receivedChunks.map((c) => [c.offset, c.bytes.byteLength]),
      [
        [0, 40],
        [70, 30],
      ],
    );
    assert.deepEqual(progresses, [40, 100]);
  });

  it("pauses when receiver disconnects (409 X-Offset: -1) and builds download URLs", async () => {
    const mockFetch = (async () =>
      new Response(null, {
        status: 409,
        headers: { "X-Offset": "-1" },
      })) as typeof fetch;

    const res = await pushStreamChunks({
      blob: new Blob(["hello"]),
      index: 99,
      startOffset: 0,
      headers: {},
      signal: new AbortController().signal,
      fetchImpl: mockFetch,
    });
    assert.deepEqual(res, { outcome: "paused" });

    assert.equal(
      buildStreamDownloadUrl("G8K2P9X4"),
      "/api/v1/clipboard?token=G8K2P9X4",
    );
    assert.equal(buildStreamDownloadUrl(""), "/api/v1/clipboard");

    let deleteHeader = "";
    await deleteStreamClipboard({
      index: 99,
      headers: {},
      fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
        deleteHeader = (init?.headers as Record<string, string>)["X-Index"];
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(deleteHeader, "99");
  });

  it("streams a lazily packed tar archive chunk by chunk", async () => {
    const archive = createTarFile([
      new File(["alpha"], "report.txt"),
      new File([new Uint8Array(1500).fill(9)], "blob.bin"),
      new File(["中文内容"], "中文.txt"),
    ]);
    const expected = new Uint8Array(await archive.arrayBuffer());

    const received: Uint8Array[] = [];
    const mockFetch = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const chunk = await (init?.body as Blob).arrayBuffer();
      received.push(new Uint8Array(chunk));
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    const result = await pushStreamChunks({
      blob: archive,
      index: 42,
      startOffset: 0,
      chunkSize: 700,
      headers: {},
      signal: new AbortController().signal,
      fetchImpl: mockFetch,
    });

    assert.deepEqual(result, { outcome: "completed" });
    const streamed = new Uint8Array(expected.length);
    let offset = 0;
    for (const chunk of received) {
      streamed.set(chunk, offset);
      offset += chunk.length;
    }
    assert.equal(offset, expected.length);
    assert.deepEqual(streamed, expected);
  });
});
