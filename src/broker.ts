import { Injectable } from "@nestjs/common";
import { createClient } from "redis";

export type StreamEntry = {
  id: string;
  message: Record<string, string>;
  deliveryCount: number;
};

type PendingRecord = {
  entry: StreamEntry;
  consumer: string;
  claimedAt: number;
  deliveryCount: number;
};

/**
 * Shared local in-memory stream + TTL cache adapter used when REDIS_URL is not set.
 * Faithfully implements Redis Streams consumer-group semantics (XADD, XREADGROUP, XACK,
 * XAUTOCLAIM with deliveryCount tracking) and TTL key-value caching so local launches
 * and automated integration tests exercise the exact same outbox/worker/recovery flows.
 */
class LocalStreamAndCache {
  private kv = new Map<string, { value: string; expiresAt: number }>();
  private streams = new Map<string, StreamEntry[]>();
  private groups = new Map<
    string,
    {
      cursor: number;
      pending: Map<string, PendingRecord>;
    }
  >();
  private seq = 1;

  async get(key: string): Promise<string | null> {
    const hit = this.kv.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.kv.delete(key);
      return null;
    }
    return hit.value;
  }

  async set(key: string, value: string, ttlSeconds = 20): Promise<void> {
    this.kv.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.kv.delete(key);
  }

  async xGroupCreate(stream: string, group: string): Promise<void> {
    const gKey = `${stream}::${group}`;
    if (!this.streams.has(stream)) this.streams.set(stream, []);
    if (!this.groups.has(gKey)) {
      this.groups.set(gKey, { cursor: 0, pending: new Map() });
    }
  }

  async xAdd(stream: string, message: Record<string, string>): Promise<string> {
    if (!this.streams.has(stream)) this.streams.set(stream, []);
    const id = `${Date.now()}-${this.seq++}`;
    this.streams.get(stream)!.push({
      id,
      message: { ...message },
      deliveryCount: 0,
    });
    return id;
  }

  async xReadGroup(
    stream: string,
    group: string,
    consumer: string,
    count = 12,
  ): Promise<StreamEntry[]> {
    await this.xGroupCreate(stream, group);
    const list = this.streams.get(stream)!;
    const g = this.groups.get(`${stream}::${group}`)!;
    const out: StreamEntry[] = [];
    while (g.cursor < list.length && out.length < count) {
      const raw = list[g.cursor++];
      const delivered: StreamEntry = {
        id: raw.id,
        message: { ...raw.message },
        deliveryCount: 1,
      };
      g.pending.set(raw.id, {
        entry: delivered,
        consumer,
        claimedAt: Date.now(),
        deliveryCount: 1,
      });
      out.push(delivered);
    }
    return out;
  }

  async xAck(stream: string, group: string, id: string): Promise<boolean> {
    const g = this.groups.get(`${stream}::${group}`);
    if (!g) return false;
    return g.pending.delete(id);
  }

  async xAutoClaim(
    stream: string,
    group: string,
    newConsumer: string,
    minIdleMs: number,
    count = 12,
  ): Promise<StreamEntry[]> {
    const g = this.groups.get(`${stream}::${group}`);
    if (!g) return [];
    const now = Date.now();
    const claimed: StreamEntry[] = [];
    for (const [id, rec] of g.pending.entries()) {
      if (claimed.length >= count) break;
      if (now - rec.claimedAt >= minIdleMs) {
        rec.consumer = newConsumer;
        rec.claimedAt = now;
        rec.deliveryCount += 1;
        rec.entry = {
          ...rec.entry,
          deliveryCount: rec.deliveryCount,
        };
        claimed.push(rec.entry);
      }
    }
    return claimed;
  }

  async stats(
    stream: string,
    group: string,
  ): Promise<{
    pendingCount: number;
    unreadCount: number;
    oldestPendingAgeMs: number;
  }> {
    const list = this.streams.get(stream) ?? [];
    const g = this.groups.get(`${stream}::${group}`);
    if (!g)
      return {
        pendingCount: 0,
        unreadCount: list.length,
        oldestPendingAgeMs: 0,
      };
    const now = Date.now();
    let oldestAge = 0;
    for (const rec of g.pending.values()) {
      oldestAge = Math.max(oldestAge, now - rec.claimedAt);
    }
    return {
      pendingCount: g.pending.size,
      unreadCount: Math.max(0, list.length - g.cursor),
      oldestPendingAgeMs: oldestAge,
    };
  }

  clearAll(): void {
    this.kv.clear();
    this.streams.clear();
    this.groups.clear();
  }
}

export const sharedLocalBroker = new LocalStreamAndCache();

@Injectable()
export class BrokerService {
  private redis = process.env.REDIS_URL
    ? createClient({
        url: process.env.REDIS_URL,
        disableOfflineQueue: true,
      })
    : null;
  private connected = false;

  constructor() {
    this.redis?.on("error", () => {
      this.connected = false;
    });
    this.redis?.on("ready", () => {
      this.connected = true;
    });
  }

  async connect(): Promise<void> {
    if (this.redis && !this.redis.isOpen) {
      try {
        await this.redis.connect();
        this.connected = true;
      } catch {
        this.connected = false;
      }
    }
  }

  get isRedisReady(): boolean {
    return Boolean(this.redis && this.redis.isReady && this.connected);
  }

  async getCache(key: string): Promise<string | null> {
    if (this.isRedisReady) {
      return this.redis!.get(key).catch(() => null);
    }
    if (!process.env.REDIS_URL) {
      return sharedLocalBroker.get(key);
    }
    return null; // Graceful fallback to PostgreSQL when Redis is temporarily offline
  }

  async setCache(key: string, value: string, ttlSeconds = 20): Promise<void> {
    if (this.isRedisReady) {
      await this.redis!.set(key, value, { EX: ttlSeconds }).catch(() => null);
      return;
    }
    if (!process.env.REDIS_URL) {
      await sharedLocalBroker.set(key, value, ttlSeconds);
    }
  }

  async delCache(key: string): Promise<void> {
    if (this.isRedisReady) {
      await this.redis!.del(key).catch(() => null);
      return;
    }
    if (!process.env.REDIS_URL) {
      await sharedLocalBroker.del(key);
    }
  }

  async ensureConsumerGroup(stream: string, group: string): Promise<void> {
    if (this.isRedisReady) {
      try {
        await this.redis!.xGroupCreate(stream, group, "0", { MKSTREAM: true });
      } catch (e) {
        if (!String(e).includes("BUSYGROUP")) throw e;
      }
      return;
    }
    await sharedLocalBroker.xGroupCreate(stream, group);
  }

  async xAdd(stream: string, message: Record<string, string>): Promise<string> {
    if (this.isRedisReady) {
      return this.redis!.xAdd(stream, "*", message);
    }
    return sharedLocalBroker.xAdd(stream, message);
  }

  async xReadGroup(
    stream: string,
    group: string,
    consumer: string,
    count = 12,
    blockMs = 250,
  ): Promise<StreamEntry[]> {
    if (this.isRedisReady) {
      const batches = (await this.redis!.xReadGroup(
        group,
        consumer,
        { key: stream, id: ">" },
        { COUNT: count, BLOCK: blockMs },
      )) as unknown as
        | { messages: { id: string; message: Record<string, string> }[] }[]
        | null;
      const out: StreamEntry[] = [];
      for (const b of batches ?? []) {
        for (const item of b.messages) {
          out.push({ id: item.id, message: item.message, deliveryCount: 1 });
        }
      }
      return out;
    }
    return sharedLocalBroker.xReadGroup(stream, group, consumer, count);
  }

  async xAck(stream: string, group: string, id: string): Promise<void> {
    if (this.isRedisReady) {
      await this.redis!.xAck(stream, group, id);
      return;
    }
    await sharedLocalBroker.xAck(stream, group, id);
  }

  async xAutoClaim(
    stream: string,
    group: string,
    consumer: string,
    minIdleMs = 5000,
    count = 12,
  ): Promise<StreamEntry[]> {
    if (this.isRedisReady) {
      const res = (await this.redis!.xAutoClaim(
        stream,
        group,
        consumer,
        minIdleMs,
        "0-0",
        { COUNT: count },
      )) as unknown as {
        messages: { id: string; message: Record<string, string> | null }[];
      };
      const pendingInfo = await this.redis!.xPendingRange(
        stream,
        group,
        "-",
        "+",
        100,
      ).catch(() => []);
      const countById = new Map(
        pendingInfo.map((p) => [p.id, p.deliveriesCounter]),
      );
      return (res.messages ?? [])
        .filter((m) => m && m.message)
        .map((m) => ({
          id: m.id,
          message: m.message!,
          deliveryCount: countById.get(m.id) ?? 2,
        }));
    }
    return sharedLocalBroker.xAutoClaim(
      stream,
      group,
      consumer,
      minIdleMs,
      count,
    );
  }

  async getStreamStats(stream: string, group: string) {
    if (this.isRedisReady) {
      try {
        const summary = await this.redis!.xPending(stream, group);
        let oldestPendingAgeMs = 0;
        if (summary.pending > 0) {
          const first = await this.redis!.xPendingRange(
            stream,
            group,
            "-",
            "+",
            1,
          );
          if (first.length > 0)
            oldestPendingAgeMs = first[0].millisecondsSinceLastDelivery;
        }
        return {
          pendingCount: summary.pending,
          unreadCount: 0,
          oldestPendingAgeMs,
        };
      } catch {
        return { pendingCount: 0, unreadCount: 0, oldestPendingAgeMs: 0 };
      }
    }
    return sharedLocalBroker.stats(stream, group);
  }
}

export const defaultBroker = new BrokerService();
