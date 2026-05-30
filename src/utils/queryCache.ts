const DB_NAME = 'BioSeqVizCache';
const DB_VERSION = 1;
const STORE_NAME = 'query_results';
const CACHE_TTL_MS = 5 * 60 * 1000;
const SHARD_SIZE = 1000;

interface CacheEntry {
  key: string;
  query: string;
  shardIndex: number;
  totalShards: number;
  rows: Array<Record<string, any>>;
  createdAt: number;
  expiresAt: number;
}

interface QueryMeta {
  key: string;
  query: string;
  totalRows: number;
  totalShards: number;
  createdAt: number;
  expiresAt: number;
}

export class QueryResultCache {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('query', 'query', { unique: false });
          store.createIndex('expiresAt', 'expiresAt', { unique: false });
          store.createIndex('shardIndex', 'shardIndex', { unique: false });
        }

        if (!db.objectStoreNames.contains('query_meta')) {
          const metaStore = db.createObjectStore('query_meta', { keyPath: 'key' });
          metaStore.createIndex('query', 'query', { unique: false });
          metaStore.createIndex('expiresAt', 'expiresAt', { unique: false });
        }
      };
    });

    return this.initPromise;
  }

  private async ensureDB(): Promise<IDBDatabase> {
    await this.init();
    if (!this.db) throw new Error('IndexedDB not initialized');
    return this.db;
  }

  getCacheKey(query: string, shardIndex: number): string {
    const hash = this.hashString(query);
    return `q_${hash}_s_${shardIndex}`;
  }

  getMetaKey(query: string): string {
    const hash = this.hashString(query);
    return `meta_${hash}`;
  }

  private hashString(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  }

  async getQueryMeta(query: string): Promise<QueryMeta | null> {
    const db = await this.ensureDB();
    const metaKey = this.getMetaKey(query);

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['query_meta'], 'readonly');
      const store = transaction.objectStore('query_meta');
      const request = store.get(metaKey);

      request.onsuccess = () => {
        const meta = request.result as QueryMeta | undefined;
        if (meta && meta.expiresAt > Date.now()) {
          resolve(meta);
        } else {
          resolve(null);
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  async setQueryMeta(meta: QueryMeta): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['query_meta'], 'readwrite');
      const store = transaction.objectStore('query_meta');
      const request = store.put(meta);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async getShard(query: string, shardIndex: number): Promise<Array<Record<string, any>> | null> {
    const db = await this.ensureDB();
    const key = this.getCacheKey(query, shardIndex);

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(key);

      request.onsuccess = () => {
        const entry = request.result as CacheEntry | undefined;
        if (entry && entry.expiresAt > Date.now()) {
          resolve(entry.rows);
        } else {
          resolve(null);
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  async setShard(
    query: string,
    shardIndex: number,
    totalShards: number,
    rows: Array<Record<string, any>>
  ): Promise<void> {
    const db = await this.ensureDB();
    const key = this.getCacheKey(query, shardIndex);
    const now = Date.now();

    const entry: CacheEntry = {
      key,
      query,
      shardIndex,
      totalShards,
      rows,
      createdAt: now,
      expiresAt: now + CACHE_TTL_MS,
    };

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.put(entry);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async getCachedQuery(
    query: string,
    page: number = 1,
    pageSize: number = SHARD_SIZE
  ): Promise<{ rows: Array<Record<string, any>>; fromCache: boolean; totalRows?: number } | null> {
    const meta = await this.getQueryMeta(query);
    if (!meta) return null;

    const startShard = Math.floor((page - 1) * pageSize / SHARD_SIZE);
    const endShard = Math.floor((page * pageSize - 1) / SHARD_SIZE);

    const allRows: Array<Record<string, any>> = [];

    for (let s = startShard; s <= endShard; s++) {
      const shard = await this.getShard(query, s);
      if (!shard) return null;
      allRows.push(...shard);
    }

    const startIndex = (page - 1) * pageSize - startShard * SHARD_SIZE;
    const endIndex = startIndex + pageSize;
    const pagedRows = allRows.slice(startIndex, endIndex);

    return {
      rows: pagedRows,
      fromCache: true,
      totalRows: meta.totalRows,
    };
  }

  async cacheShards(
    query: string,
    allRows: Array<Record<string, any>>,
    shardSize: number = SHARD_SIZE
  ): Promise<void> {
    const totalShards = Math.ceil(allRows.length / shardSize);
    const now = Date.now();

    await this.setQueryMeta({
      key: this.getMetaKey(query),
      query,
      totalRows: allRows.length,
      totalShards,
      createdAt: now,
      expiresAt: now + CACHE_TTL_MS,
    });

    for (let s = 0; s < totalShards; s++) {
      const start = s * shardSize;
      const end = Math.min(start + shardSize, allRows.length);
      const shardRows = allRows.slice(start, end);
      await this.setShard(query, s, totalShards, shardRows);
    }
  }

  async clearExpired(): Promise<void> {
    const db = await this.ensureDB();
    const now = Date.now();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME, 'query_meta'], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const metaStore = transaction.objectStore('query_meta');
      const index = store.index('expiresAt');
      const metaIndex = metaStore.index('expiresAt');

      const range = IDBKeyRange.upperBound(now, true);
      let count = 0;

      const deleteCursor = (cursor: IDBCursorWithValue | null) => {
        if (!cursor) {
          if (++count === 2) resolve();
          return;
        }
        cursor.delete();
        cursor.continue();
      };

      index.openCursor(range).onsuccess = (e) => {
        deleteCursor((e.target as IDBRequest<IDBCursorWithValue | null>).result);
      };

      metaIndex.openCursor(range).onsuccess = (e) => {
        deleteCursor((e.target as IDBRequest<IDBCursorWithValue | null>).result);
      };

      transaction.onerror = () => reject(transaction.error);
    });
  }

  async clearAll(): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME, 'query_meta'], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const metaStore = transaction.objectStore('query_meta');

      let completed = 0;
      const checkDone = () => {
        if (++completed === 2) resolve();
      };

      const clear1 = store.clear();
      const clear2 = metaStore.clear();
      clear1.onsuccess = checkDone;
      clear2.onsuccess = checkDone;

      transaction.onerror = () => reject(transaction.error);
    });
  }

  async getStats(): Promise<{ shardCount: number; metaCount: number; totalRows: number }> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME, 'query_meta'], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const metaStore = transaction.objectStore('query_meta');

      let shardCount = 0;
      let metaCount = 0;
      let totalRows = 0;
      let completed = 0;

      const checkDone = () => {
        if (++completed === 2) {
          resolve({ shardCount, metaCount, totalRows });
        }
      };

      store.count().onsuccess = (e) => {
        shardCount = (e.target as IDBRequest<number>).result;
        checkDone();
      };

      metaStore.getAll().onsuccess = (e) => {
        const metas = (e.target as IDBRequest<QueryMeta[]>).result;
        metaCount = metas.length;
        totalRows = metas.reduce((sum, m) => sum + m.totalRows, 0);
        checkDone();
      };

      transaction.onerror = () => reject(transaction.error);
    });
  }
}

export const queryCache = new QueryResultCache();

export async function shardedQueryWithCache(
  queryFn: (offset: number, limit: number) => Promise<Array<Record<string, any>>>,
  query: string,
  page: number = 1,
  pageSize: number = 1000,
  shardSize: number = SHARD_SIZE
): Promise<{
  rows: Array<Record<string, any>>;
  totalRows?: number;
  fromCache: boolean;
  truncated: boolean;
}> {
  const cached = await queryCache.getCachedQuery(query, page, pageSize);
  if (cached) {
    return {
      ...cached,
      truncated: page * pageSize < (cached.totalRows ?? 0),
    };
  }

  const startOffset = (page - 1) * pageSize;
  const endOffset = page * pageSize;
  const startShard = Math.floor(startOffset / shardSize);
  const endShard = Math.floor((endOffset - 1) / shardSize);

  const allShards: Array<Record<string, any>> = [];
  let foundEnd = false;

  for (let s = startShard; s <= endShard + 2; s++) {
    const cachedShard = await queryCache.getShard(query, s);
    if (cachedShard) {
      allShards.push(...cachedShard);
      if (cachedShard.length < shardSize) {
        foundEnd = true;
        break;
      }
    } else {
      const shardOffset = s * shardSize;
      const shardData = await queryFn(shardOffset, shardSize);
      await queryCache.setShard(query, s, Math.ceil(shardData.length / shardSize), shardData);
      allShards.push(...shardData);

      if (shardData.length < shardSize) {
        foundEnd = true;
        break;
      }
    }
  }

  const meta = await queryCache.getQueryMeta(query);
  if (!meta && foundEnd) {
    await queryCache.setQueryMeta({
      key: queryCache.getMetaKey(query),
      query,
      totalRows: (startShard * shardSize) + allShards.length,
      totalShards: endShard + 1,
      createdAt: Date.now(),
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }

  const pageStart = (page - 1) * pageSize - startShard * shardSize;
  const pageEnd = pageStart + pageSize;
  const pagedRows = allShards.slice(pageStart, pageEnd);

  const truncated = !foundEnd || pagedRows.length === pageSize;

  return {
    rows: pagedRows,
    totalRows: meta?.totalRows,
    fromCache: false,
    truncated,
  };
}
