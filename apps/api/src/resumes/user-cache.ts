/** Small in-memory cache with an age limit and a size limit. Every entry belongs to one user. */
export class UserCache<T> {
  private readonly map = new Map<string, { value: T; expires: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
  ) {}

  get(userId: string, key: string): T | undefined {
    const k = `${userId}:${key}`;
    const hit = this.map.get(k);
    if (!hit) return undefined;
    this.map.delete(k);
    if (hit.expires < Date.now()) return undefined;
    this.map.set(k, hit); // most recently used goes last
    return hit.value;
  }

  set(userId: string, key: string, value: T): void {
    const k = `${userId}:${key}`;
    this.map.delete(k);
    this.map.set(k, { value, expires: Date.now() + this.ttlMs });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
}
