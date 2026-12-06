import { useState } from 'react'

/** 一覧の初期表示件数。残りは「さらに表示」で増やす。 */
export const DEFAULT_PAGE_SIZE = 20

/**
 * 一覧を少しずつ描く。絞り込みや並べ替えで items が差し替わったら先頭に戻す。
 * items は useMemo などで安定させておくこと（毎回新しい配列だと戻り続ける）。
 */
export function useVisibleCount<T>(items: T[], step: number = DEFAULT_PAGE_SIZE) {
  const [state, setState] = useState({ items, count: step })

  // items が変わったら表示件数をリセットする（レンダー中の調整）
  if (state.items !== items) {
    setState({ items, count: step })
  }
  const count = state.items === items ? state.count : step

  return {
    /** いま描く分だけ切り出した配列。 */
    visible: items.slice(0, count),
    /** まだ描いていない件数。0 なら「さらに表示」は要らない。 */
    remaining: Math.max(0, items.length - count),
    /** 次の step 件を足す。 */
    showMore: () => setState((prev) => ({ items, count: prev.count + step })),
    step,
  }
}
