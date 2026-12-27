import type { GeminiCard } from '../config/gemini.ts';

export function selectCardForRunIndex(
  runIndex: number | undefined,
  cards: readonly GeminiCard[],
): { card: GeminiCard; index: number } {
  if (!cards || cards.length === 0) {
    throw new Error('未配置支付卡片');
  }
  if (cards.length === 1) {
    return { card: { ...cards[0] }, index: 0 };
  }
  if (typeof runIndex !== 'number' || !Number.isSafeInteger(runIndex) || runIndex < 1) {
    throw new Error(`无效的执行序号: ${String(runIndex)}`);
  }
  const index = (runIndex - 1) % cards.length;
  return { card: { ...cards[index] }, index };
}
