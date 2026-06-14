import { useState } from 'react'

// 結果スライド。テーマパレットをアイシャドウパレット風に見せる。
export default function PalettePanel({ spectrum, isClustering, revealedPalette, paletteSize, isPortrait }) {
  // 直近にコピーしたHEX（一瞬チェックを出すため）
  const [copiedHex, setCopiedHex] = useState(null)

  const copyHex = (hex) => {
    navigator.clipboard?.writeText(hex)
    setCopiedHex(hex)
    window.setTimeout(() => {
      setCopiedHex((current) => (current === hex ? null : current))
    }, 1200)
  }

  const emptySlotCount = Math.max(0, paletteSize - revealedPalette.length)

  // 縦長（ショート）ではパンと間隔を小さくして枠に収める
  const panSize = isPortrait ? 50 : 82
  const panRadius = isPortrait ? 12 : 18
  const cellGap = isPortrait ? 10 : 18
  const casePadding = isPortrait ? 16 : 26

  return (
    <div style={styles.panel}>
      <div style={styles.section}>
        <div style={styles.sectionTitle}>palette</div>

        {/* アイシャドウパレットのケース（ガラス調） */}
        <div style={{ ...styles.compact, padding: casePadding }}>
          <div style={{ ...styles.panGrid, columnGap: cellGap, rowGap: cellGap }}>
            {revealedPalette.map((swatch) => (
              <button
                key={swatch.hex + swatch.size}
                type="button"
                onClick={() => copyHex(swatch.hex)}
                style={styles.panButton}
                title="クリックでHEXをコピー"
              >
                {/* 色のパン（艶のあるハイライト付き） */}
                <span
                  style={{
                    ...styles.pan,
                    width: panSize,
                    height: panSize,
                    borderRadius: panRadius,
                    backgroundColor: swatch.hex,
                  }}
                >
                  <span style={{ ...styles.gloss, borderRadius: panRadius }} />
                </span>
                <span style={{ ...styles.hex, fontSize: isPortrait ? 11 : 13 }}>
                  {copiedHex === swatch.hex ? 'コピー済み' : swatch.hex}
                </span>
              </button>
            ))}
            {/* これから出てくる色ぶんの空きパン（枠が動かないように） */}
            {isClustering &&
              Array.from({ length: emptySlotCount }).map((_, index) => (
                <div key={`slot-${index}`} style={styles.panButton}>
                  <span
                    style={{ ...styles.emptyPan, width: panSize, height: panSize, borderRadius: panRadius }}
                  />
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  )
}

const PAN_SIZE = 82

const styles = {
  panel: {
    // 結果スライドの右側（内容サイズ）
    flex: '0 0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    alignItems: 'center',
  },
  sectionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 15,
    fontWeight: 600,
    letterSpacing: '0.04em',
    color: 'var(--color-text)',
  },
  countBadge: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-secondary)',
    background: 'rgba(255, 255, 255, 0.5)',
    borderRadius: 999,
    padding: '2px 10px',
  },
  compact: {
    // アイシャドウパレットのケース
    padding: 26,
    borderRadius: 30,
    background: 'linear-gradient(145deg, rgba(255,255,255,0.65), rgba(255,255,255,0.32))',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
    border: '1px solid var(--glass-border)',
    boxShadow:
      '0 20px 50px var(--color-shadow), inset 0 1px 1px rgba(255, 255, 255, 0.8)',
  },
  panGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(5, auto)',
    columnGap: 18,
    rowGap: 16,
    justifyContent: 'center',
  },
  panButton: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 9,
    padding: 0,
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    font: 'inherit',
    animation: 'popIn 0.45s ease-out',
  },
  pan: {
    // 色のパン（丸角スクエア・粉っぽい押し込み感）
    position: 'relative',
    width: PAN_SIZE,
    height: PAN_SIZE,
    borderRadius: 18,
    overflow: 'hidden',
    boxShadow:
      'inset 0 2px 5px rgba(255,255,255,0.55), inset 0 -5px 11px rgba(50,90,120,0.28), 0 3px 9px var(--color-shadow)',
  },
  gloss: {
    // 斜めの艶ハイライト
    position: 'absolute',
    inset: 0,
    borderRadius: 18,
    background:
      'linear-gradient(135deg, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.12) 34%, rgba(255,255,255,0) 60%)',
    pointerEvents: 'none',
  },
  hex: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 13,
    letterSpacing: '0.02em',
    color: 'var(--color-text-secondary)',
  },
  emptyPan: {
    // まだ出ていないパン（くぼんだ空き）
    width: PAN_SIZE,
    height: PAN_SIZE,
    borderRadius: 18,
    background: 'rgba(255, 255, 255, 0.22)',
    boxShadow: 'inset 0 2px 6px rgba(80, 130, 160, 0.18)',
    border: '1px solid var(--glass-border)',
  },
}
