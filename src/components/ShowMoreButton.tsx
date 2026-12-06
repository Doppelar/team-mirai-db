interface ShowMoreButtonProps {
  /** まだ描いていない件数。0 なら何も出さない。 */
  remaining: number
  /** 1 回で増える件数。 */
  step: number
  /** 数え方。月ごとの一覧なら 'か月' など。 */
  unit?: string
  onClick: () => void
}

/** 一覧の下に出す「さらに表示」。残り件数も知らせる。 */
export default function ShowMoreButton({
  remaining,
  step,
  unit = '件',
  onClick,
}: ShowMoreButtonProps) {
  if (remaining <= 0) return null
  const next = Math.min(step, remaining)

  return (
    <div className="mt-6 flex justify-center">
      <button
        type="button"
        onClick={onClick}
        className="px-5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
      >
        さらに{next}
        {unit}を表示（残り{remaining}
        {unit}）
      </button>
    </div>
  )
}
