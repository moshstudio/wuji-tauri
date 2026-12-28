class SimpleLRUCache<K, V> {
  private readonly cache = new Map<K, V>();
  private weight = 0;

  constructor(
    private readonly maxSize: number,
    private readonly budget?: { maxWeight: number; weight: (value: V) => number },
  ) {}

  has(key: K): boolean {
    return this.cache.has(key);
  }

  get(key: K): V | undefined {
    if (!this.cache.has(key))
      return undefined;
    const value = this.cache.get(key)!;
    // LRU 逻辑：访问后重新插入，保持最近使用
    this.cache.delete(key);
    this.cache.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.delete(key);
    const weight = this.budget?.weight(value) ?? 0;
    const maxWeight = this.budget?.maxWeight ?? Infinity;
    if (this.maxSize <= 0 || weight > maxWeight)
      return;

    while (this.cache.size >= this.maxSize || this.weight + weight > maxWeight) {
      const oldest = this.cache.keys().next();
      if (oldest.done)
        break;
      this.delete(oldest.value);
    }
    this.cache.set(key, value);
    this.weight += weight;
  }

  delete(key: K): void {
    if (this.budget && this.cache.has(key))
      this.weight -= this.budget.weight(this.cache.get(key)!);
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
    this.weight = 0;
  }
}

export { SimpleLRUCache };
export default SimpleLRUCache;
