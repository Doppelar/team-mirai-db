import { useMemo, useState } from 'react'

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

  // 一覧側の useMemo を効かせるため、中身が変わらないうちは同じ配列を返す
  const visible = useMemo(() => items.slice(0, count), [items, count])

  return {
    /** いま描く分だけ切り出した配列。 */
    visible,
    /** まだ描いていない件数。0 なら「さらに表示」は要らない。 */
    remaining: Math.max(0, items.length - visible.length),
    /** 次の step 件を足す。 */
    showMore: () => setState((prev) => ({ items, count: prev.count + step })),
    step,
  }
}
