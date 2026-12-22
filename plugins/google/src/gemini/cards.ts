import type { GeminiCard } from '../config/gemini.ts';

interface CardPoolState {
  signature: string;
  cards: GeminiCard[];
  nextIdx: number;
}

export class CardPoolAllocator {
  private readonly pools = new Map<string, CardPoolState>();

  next(parentTaskId: string, cards: GeminiCard[]): { card: GeminiCard; index: number } {
    if (!cards || cards.length === 0) {
      throw new Error('未配置支付卡片');
    }
    if (cards.length === 1) {
      return { card: cards[0], index: 0 };
    }
    const key = String(parentTaskId ?? '').trim();
    if (!key) {
      return { card: cards[0], index: 0 };
    }
    const sig = cardPoolSignature(cards);
    let st = this.pools.get(key);
    if (!st || st.signature !== sig) {
      st = {
        signature: sig,
        cards: cards.map((c) => ({ ...c })),
        nextIdx: 0,
      };
      this.pools.set(key, st);
    }
    const idx = st.nextIdx % st.cards.length;
    st.nextIdx++;
    return { card: st.cards[idx], index: idx };
  }

  clear(parentTaskId: string): void {
    const key = String(parentTaskId ?? '').trim();
    if (key) {
      this.pools.delete(key);
    }
  }
}

const defaultCardAllocator = new CardPoolAllocator();

export function allocateCardForTask(
  parentTaskId: string,
  cards: GeminiCard[],
): { card: GeminiCard; index: number } {
  return defaultCardAllocator.next(parentTaskId, cards);
}

export function clearTaskCardPool(parentTaskId: string): void {
  defaultCardAllocator.clear(parentTaskId);
}

function cardPoolSignature(cards: GeminiCard[]): string {
  return cards
    .map((c) => `${c.number}|${c.expiry}|${c.cvv}|${c.zip}|${c.name}`)
    .join('\n');
}
