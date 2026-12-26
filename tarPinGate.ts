/**
 * 4-digit PIN gate for the Download Full TAR panel.
 * Verification uses an FNV-1a digest so the code is never rendered visibly on locked UI.
 */
const EXPECTED_PIN_HASH = 3913699336 >>> 0;

function fnv1a32(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function verifyDownloadPin(input: string): boolean {
  const clean = String(input || "").replace(/\D/g, "");
  if (clean.length !== 4) return false;
  return fnv1a32(clean) === EXPECTED_PIN_HASH;
}

export class TarPinGate {
  private unlocked = false;
  private buffer = "";

  isUnlocked(): boolean { return this.unlocked; }
  getBuffer(): string { return this.buffer; }

  setInput(val: string): void {
    this.buffer = String(val || "").replace(/\D/g, "").slice(0, 4);
  }

  appendDigit(d: string): void {
    const clean = String(d || "").replace(/\D/g, "");
    if (!clean) return;
    if (this.buffer.length < 4) this.buffer = (this.buffer + clean).slice(0, 4);
  }

  clear(): void {
    this.buffer = "";
  }

  backspace(): void {
    this.buffer = this.buffer.slice(0, -1);
  }

  tryUnlock(code?: string): boolean {
    const candidate = code !== undefined ? code : this.buffer;
    if (verifyDownloadPin(candidate)) {
      this.unlocked = true;
      this.buffer = "";
      return true;
    }
    return false;
  }

  lock(): void {
    this.unlocked = false;
    this.buffer = "";
  }
}
