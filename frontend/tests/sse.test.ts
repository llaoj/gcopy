import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { consumeSSEStream } from "../lib/sse";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe("consumeSSEStream", () => {
  it("reassembles split chunks, skips comments, and emits complete data payloads", async () => {
    const received: string[] = [];
    const stream = streamFromChunks([
      ": ping\n\n",
      'data: {"index":1764334000123,',
      '"type":"text"}\r\n\r\n',
      'data: {"index":1764334000456}\n\n',
    ]);

    await consumeSSEStream(stream, (data) => {
      received.push(data);
    });

    assert.deepEqual(received, [
      '{"index":1764334000123,"type":"text"}',
      '{"index":1764334000456}',
    ]);
  });

  it("joins multi-line data events and flushes trailing event at EOF", async () => {
    const received: string[] = [];
    const stream = streamFromChunks([
      "event: message\ndata: line1\ndata: line2\n\n",
      'data: {"index":42}',
    ]);

    await consumeSSEStream(stream, (data) => {
      received.push(data);
    });

    assert.deepEqual(received, ["line1\nline2", '{"index":42}']);
  });
});
