import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildStreamDownloadUrl,
  deleteStreamClipboard,
  pushStreamChunks,
  registerStreamClipboard,
  type StreamChunkPut,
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

    const putImpl: StreamChunkPut = async ({ headers, body }) => {
      callCount += 1;
      const chunkStart = Number(headers["X-Offset"]);
      const bytes = new Uint8Array(await body.arrayBuffer());

      // Simulate transient 502 on 2nd call
      if (callCount === 2) {
        return { status: 502, offsetHeader: null };
      }
      // Simulate Range jump to offset 70 on 3rd call
      if (callCount === 3) {
        return { status: 409, offsetHeader: "70" };
      }

      receivedChunks.push({ offset: chunkStart, bytes });
      return {
        status: 200,
        offsetHeader: String(chunkStart + bytes.byteLength),
      };
    };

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
      putImpl,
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
    assert.deepEqual(progresses, [40, 70, 100]);
  });

  it("pauses when receiver disconnects (409 X-Offset: -1) and builds download URLs", async () => {
    const putImpl: StreamChunkPut = async () => ({
      status: 409,
      offsetHeader: "-1",
    });

    const res = await pushStreamChunks({
      blob: new Blob(["hello"]),
      index: 99,
      startOffset: 0,
      headers: {},
      signal: new AbortController().signal,
      putImpl,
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
    const putImpl: StreamChunkPut = async ({ body }) => {
      const chunk = await body.arrayBuffer();
      received.push(new Uint8Array(chunk));
      return { status: 200, offsetHeader: null };
    };

    const result = await pushStreamChunks({
      blob: archive,
      index: 42,
      startOffset: 0,
      chunkSize: 700,
      headers: {},
      signal: new AbortController().signal,
      putImpl,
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

  it("reports in-chunk transport progress and calibrates it with acked offsets", async () => {
    const blob = new Blob([new Uint8Array(100)]);
    const progresses: number[] = [];
    const putImpl: StreamChunkPut = async ({
      headers,
      body,
      onUploadProgress,
    }) => {
      const chunkStart = Number(headers["X-Offset"]);
      onUploadProgress?.(body.size);
      return {
        status: 200,
        offsetHeader: String(chunkStart + body.size),
      };
    };

    const result = await pushStreamChunks({
      blob,
      index: 7,
      startOffset: 0,
      chunkSize: 40,
      headers: {},
      signal: new AbortController().signal,
      progressThrottleMs: 0,
      onProgress: (percent) => progresses.push(percent),
      putImpl,
    });

    assert.deepEqual(result, { outcome: "completed" });
    // 40 and 80 come from transport progress inside each chunk, 99 is the cap
    // while the last chunk is in flight, and 100 only arrives with the ack.
    assert.deepEqual(progresses, [40, 80, 99, 100]);
  });

  it("keeps progress below 100 until the final byte is acknowledged", async () => {
    const blob = new Blob([new Uint8Array(1000)]);
    const progresses: number[] = [];
    const putImpl: StreamChunkPut = async ({ headers, body }) => {
      const chunkStart = Number(headers["X-Offset"]);
      return {
        status: 200,
        offsetHeader: String(chunkStart + body.size),
      };
    };

    const result = await pushStreamChunks({
      blob,
      index: 11,
      startOffset: 0,
      chunkSize: 999,
      headers: {},
      signal: new AbortController().signal,
      onProgress: (percent) => progresses.push(percent),
      putImpl,
    });

    assert.deepEqual(result, { outcome: "completed" });
    // 999/1000 wraps to 100 with Math.round; the last byte is still in flight.
    assert.deepEqual(progresses, [99, 100]);
  });

  it("sends chunks through XHR with the expected headers and upload progress", async () => {
    class FakeXMLHttpRequest {
      static last: FakeXMLHttpRequest | null = null;
      method = "";
      url = "";
      status = 0;
      headers: Record<string, string> = {};
      responseHeaders: Record<string, string> = {};
      upload: {
        onprogress?: (event: {
          lengthComputable: boolean;
          loaded: number;
        }) => void;
      } = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;

      constructor() {
        FakeXMLHttpRequest.last = this;
      }

      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }

      setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
      }

      getResponseHeader(name: string) {
        return this.responseHeaders[name.toLowerCase()] ?? null;
      }

      send(body: Blob) {
        setTimeout(() => {
          this.upload.onprogress?.({
            lengthComputable: true,
            loaded: body.size,
          });
          this.status = 200;
          this.responseHeaders["x-offset"] = String(
            Number(this.headers["X-Offset"]) + body.size,
          );
          this.onload?.();
        }, 0);
      }

      abort() {
        this.onabort?.();
      }
    }

    const globalWithXHR = globalThis as typeof globalThis & {
      XMLHttpRequest?: typeof XMLHttpRequest;
    };
    const original = globalWithXHR.XMLHttpRequest;
    globalWithXHR.XMLHttpRequest =
      FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;

    try {
      const progresses: number[] = [];
      const result = await pushStreamChunks({
        blob: new Blob([new Uint8Array(8)]),
        index: 5,
        startOffset: 0,
        chunkSize: 8,
        headers: { Authorization: "Bearer G8K2P9X4" },
        signal: new AbortController().signal,
        progressThrottleMs: 0,
        onProgress: (percent) => progresses.push(percent),
      });

      assert.deepEqual(result, { outcome: "completed" });
      assert.deepEqual(progresses, [99, 100]);

      const xhr = FakeXMLHttpRequest.last;
      assert.ok(xhr);
      assert.equal(xhr.method, "PUT");
      assert.equal(xhr.url, "/api/v1/clipboard");
      assert.equal(xhr.headers["X-Index"], "5");
      assert.equal(xhr.headers["X-Offset"], "0");
      assert.equal(xhr.headers["Authorization"], "Bearer G8K2P9X4");
    } finally {
      globalWithXHR.XMLHttpRequest = original;
    }
  });
});
