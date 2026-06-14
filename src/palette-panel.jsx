import { useState } from 'react'

// 結果スライド。整理前の「集めた全色」の帯と、整理後の「テーマパレット」を見せる。
export default function PalettePanel({ spectrum, isClustering, revealedPalette, paletteSize }) {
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

  return (
    <div style={styles.panel}>
      {/* 「集めた全色」の帯は、テーマパレットと同じ画面だとややこしいので一旦非表示にしている。
          戻したくなったら下のブロックのコメントを外す。
      {spectrum.length > 0 && (
        <div style={styles.section}>
          <div style={styles.sectionTitle}>
            集めた全色
            <span style={styles.subLabel}>整理前</span>
          </div>
          <div style={styles.spectrumBar}>
            {spectrum.map((block, index) => (
              <span
                key={index}
                style={{ flexGrow: block.weight, flexBasis: 0, height: '100%', backgroundColor: block.color }}
              />
            ))}
          </div>
        </div>
      )}
      */}

      {/* テーマパレット（縦並びで1色ずつ確定） */}
      <div style={styles.section}>
        <div style={styles.sectionTitle}>
          テーマパレット
          {isClustering && <span style={styles.countBadge}>生成中…</span>}
        </div>
        <div style={styles.paletteList}>
          {revealedPalette.map((swatch) => (
            <button
              key={swatch.hex + swatch.size}
              type="button"
              onClick={() => copyHex(swatch.hex)}
              style={styles.swatchButton}
              title="クリックでHEXをコピー"
            >
              <span style={{ ...styles.swatch, backgroundColor: swatch.hex }} />
              <span style={styles.hex}>{swatch.hex}</span>
              <span style={styles.copyHint}>
                {copiedHex === swatch.hex ? 'コピー済み' : ''}
              </span>
            </button>
          ))}
          {/* これから出てくる色ぶんの空きスロット（枠が動かないように） */}
          {isClustering &&
            Array.from({ length: emptySlotCount }).map((_, index) => (
              <div key={`slot-${index}`} style={styles.swatchButton}>
                <span style={styles.emptySlot} />
              </div>
            ))}
        </div>
      </div>
    </div>
  )
}

const styles = {
  panel: {
    // 結果スライドの右3/4
    flex: '3 1 0',
    minWidth: 0,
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
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--color-text-secondary)',
  },
  subLabel: {
    fontSize: 12,
    fontWeight: 400,
    color: 'var(--color-text-secondary)',
  },
  countBadge: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-secondary)',
    background: 'var(--color-background-secondary)',
    borderRadius: 999,
    padding: '2px 8px',
  },
  spectrumBar: {
    display: 'flex',
    width: '100%',
    height: 36,
    borderRadius: 12,
    overflow: 'hidden',
    boxShadow: '0 1px 4px var(--color-shadow)',
    animation: 'popIn 0.5s ease-out',
  },
  paletteList: {
    // 色を5個ずつ2行に並べる。カラーコードは各色の下。
    display: 'grid',
    gridTemplateColumns: 'repeat(5, auto)',
    columnGap: 28,
    rowGap: 22,
    justifyContent: 'center',
  },
  swatchButton: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 10,
    padding: 4,
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    font: 'inherit',
    animation: 'popIn 0.5s ease-out',
  },
  swatch: {
    width: 92,
    height: 92,
    borderRadius: 999,
    boxShadow: '0 4px 14px var(--color-shadow)',
  },
  hex: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 16,
    letterSpacing: '0.02em',
    color: 'var(--color-text)',
  },
  copyHint: {
    fontSize: 11,
    height: 14,
    color: 'var(--color-accent)',
  },
  emptySlot: {
    width: 92,
    height: 92,
    borderRadius: 999,
    border: '2px dashed var(--color-border)',
  },
}
