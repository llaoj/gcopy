import type { Clipboard } from "../lib/clipboard";
import { db } from "./db";
import {
  HISTORY_PIN_LIMIT,
  HISTORY_RECENT_LIMIT,
  HistoryItemEntity,
  sortByCreatedAtDesc,
} from "./history";

let lastCreatedAtMs = 0;

function nextHistoryTimestamp(): string {
  const nowMs = Math.max(Date.now(), lastCreatedAtMs + 1);
  lastCreatedAtMs = nowMs;
  return new Date(nowMs).toISOString();
}

export async function saveHistoryItem(
  input: Clipboard & { pin?: string },
): Promise<void> {
  const { data, ...rest } = input;
  const buffer = await data.arrayBuffer();
  const item: HistoryItemEntity = {
    ...rest,
    dataArrayBuffer: buffer.slice(0),
    dataType: data.type,
    createdAt: nextHistoryTimestamp(),
    pin: input.pin === "true" ? "true" : "false",
  };

  await db.transaction("rw", db.history, async () => {
    await db.history.put(item);
    const items = await db.history.where("pin").equals("false").toArray();
    const stale = sortByCreatedAtDesc(items).slice(HISTORY_RECENT_LIMIT);
    if (stale.length > 0) {
      await db.history.bulkDelete(
        stale.map((staleItem) => staleItem.createdAt!),
      );
    }
  });
}

export async function pinHistoryItem(createdAt: string): Promise<boolean> {
  const count = await db.history.where("pin").equals("true").count();
  if (count >= HISTORY_PIN_LIMIT) {
    return false;
  }
  await db.history.update(createdAt, { pin: "true" });
  return true;
}

export async function unpinHistoryItem(createdAt: string): Promise<void> {
  await db.history.update(createdAt, { pin: "false" });
}

export async function deleteHistoryItem(createdAt: string): Promise<void> {
  await db.history.delete(createdAt);
}
