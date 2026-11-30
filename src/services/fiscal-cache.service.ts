import fs from 'fs';
import path from 'path';
import { env } from '../config/env';

export interface FiscalCacheRecord<T = any> {
  key: string;
  cnpj: string;
  uf: string;
  source: string;
  cachedAt: string;
  expiresAt: string;
  data: T;
}

type FiscalCacheStore = Record<string, FiscalCacheRecord<any>>;

const DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * Cache fiscal persistente em disco (`data/fiscal-cache.json`), indexado por `${cnpj}_${uf}`.
 * Evita consumo excessivo nas consultas pagas do CCC e rate limit nas APIs públicas de CNPJ.
 */
export class FiscalCacheService {
  private readonly cacheDir: string;
  private readonly cacheFilePath: string;

  constructor(cacheFilePath?: string) {
    if (cacheFilePath) {
      this.cacheFilePath = path.resolve(cacheFilePath);
      this.cacheDir = path.dirname(this.cacheFilePath);
    } else {
      this.cacheDir = path.resolve(process.cwd(), 'data');
      this.cacheFilePath = path.join(this.cacheDir, 'fiscal-cache.json');
    }
  }

  public static buildKey(cnpj: string, uf: string): string {
    const cleanCnpj = String(cnpj || '').replace(/\D/g, '');
    const cleanUf = String(uf || '').trim().toUpperCase();
    return `${cleanCnpj}_${cleanUf}`;
  }

  private ensureCacheFileExists(): void {
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
    if (!fs.existsSync(this.cacheFilePath)) {
      fs.writeFileSync(this.cacheFilePath, '{}', 'utf-8');
    }
  }

  private readStore(): FiscalCacheStore {
    try {
      this.ensureCacheFileExists();
      const raw = fs.readFileSync(this.cacheFilePath, 'utf-8').trim();
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as FiscalCacheStore)
        : {};
    } catch {
      return {};
    }
  }

  private writeStore(store: FiscalCacheStore): void {
    try {
      this.ensureCacheFileExists();
      const payload = JSON.stringify(store, null, 2);
      const tempPath = `${this.cacheFilePath}.tmp.${process.pid}`;
      try {
        fs.writeFileSync(tempPath, payload, 'utf-8');
        fs.renameSync(tempPath, this.cacheFilePath);
      } catch {
        // Fallback seguro caso o rename atômico falhe (ex: lock temporário no Windows)
        fs.writeFileSync(this.cacheFilePath, payload, 'utf-8');
        if (fs.existsSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      }
    } catch (err: any) {
      console.warn(`[FiscalCache] Aviso ao persistir cache fiscal em disco: ${err?.message || err}`);
    }
  }

  private isExpired(record: FiscalCacheRecord<any>, nowMs: number = Date.now()): boolean {
    if (!record || !record.expiresAt) return true;
    const expiresMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiresMs)) return true;
    return nowMs >= expiresMs;
  }

  /**
   * Busca entrada exata por `${cnpj}_${uf}` se ainda estiver dentro do TTL.
   */
  public get<T = any>(cnpj: string, uf: string): FiscalCacheRecord<T> | null {
    const key = FiscalCacheService.buildKey(cnpj, uf);
    const store = this.readStore();
    const entry = store[key];
    if (!entry || this.isExpired(entry)) {
      return null;
    }
    return entry as FiscalCacheRecord<T>;
  }

  /**
   * Procura uma entrada válida em cache pelo CNPJ antes mesmo de consultar a UF externamente.
   * Caso haja mais de uma UF em cache para o mesmo CNPJ, retorna a mais recente válida.
   */
  public findValidByCnpj<T = any>(cnpj: string): FiscalCacheRecord<T> | null {
    const cleanCnpj = String(cnpj || '').replace(/\D/g, '');
    if (cleanCnpj.length !== 14) return null;

    const prefix = `${cleanCnpj}_`;
    const store = this.readStore();
    const nowMs = Date.now();

    let latest: FiscalCacheRecord<T> | null = null;
    let latestCachedMs = -1;

    for (const [key, entry] of Object.entries(store)) {
      if (!key.startsWith(prefix)) continue;
      if (!entry || this.isExpired(entry, nowMs)) continue;

      const cachedMs = Date.parse(entry.cachedAt) || 0;
      if (cachedMs >= latestCachedMs) {
        latestCachedMs = cachedMs;
        latest = entry as FiscalCacheRecord<T>;
      }
    }

    return latest;
  }

  /**
   * Salva resultado fiscal bem-sucedido no cache com TTL configurável (padrão 15 dias).
   * Remove automaticamente registros expirados para manter o arquivo enxuto.
   */
  public set<T = any>(
    cnpj: string,
    uf: string,
    data: T,
    source: string,
    ttlDays?: number
  ): FiscalCacheRecord<T> {
    const cleanCnpj = String(cnpj || '').replace(/\D/g, '');
    const cleanUf = String(uf || '').trim().toUpperCase();
    const key = FiscalCacheService.buildKey(cleanCnpj, cleanUf);

    const effectiveTtlDays =
      typeof ttlDays === 'number' && Number.isFinite(ttlDays) && ttlDays > 0
        ? ttlDays
        : env.FISCAL_CACHE_TTL_DAYS;

    const nowMs = Date.now();
    const record: FiscalCacheRecord<T> = {
      key,
      cnpj: cleanCnpj,
      uf: cleanUf,
      source,
      cachedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + effectiveTtlDays * DAY_IN_MS).toISOString(),
      data,
    };

    const store = this.readStore();
    const prunedStore: FiscalCacheStore = {};

    for (const [existingKey, existingRecord] of Object.entries(store)) {
      if (!this.isExpired(existingRecord, nowMs)) {
        prunedStore[existingKey] = existingRecord;
      }
    }

    prunedStore[key] = record;
    this.writeStore(prunedStore);

    return record;
  }

  public delete(cnpj: string, uf?: string): void {
    const cleanCnpj = String(cnpj || '').replace(/\D/g, '');
    const store = this.readStore();

    if (uf) {
      delete store[FiscalCacheService.buildKey(cleanCnpj, uf)];
    } else {
      const prefix = `${cleanCnpj}_`;
      for (const key of Object.keys(store)) {
        if (key.startsWith(prefix)) {
          delete store[key];
        }
      }
    }

    this.writeStore(store);
  }

  public clear(): void {
    this.writeStore({});
  }

  public getFilePath(): string {
    this.ensureCacheFileExists();
    return this.cacheFilePath;
  }
}

export const fiscalCacheService = new FiscalCacheService();
