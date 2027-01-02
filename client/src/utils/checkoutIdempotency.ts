export class CheckoutIdempotency {
  private current: { sku: string; quoteLockedAt: number | null; key: string } | null = null;

  keyFor(sku: string, quoteLockedAt: number | null): string {
    if (!this.current || this.current.sku !== sku || this.current.quoteLockedAt !== quoteLockedAt) {
      this.current = { sku, quoteLockedAt, key: crypto.randomUUID() };
    }
    return this.current.key;
  }

  reset(): void {
    this.current = null;
  }
}
