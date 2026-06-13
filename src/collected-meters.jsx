// スキャン中スライドの「集めた色」。各画像のメーターをサムネイル付きで積み上げる。
export default function CollectedMeters({ imageCount, processedCount, collectedMeters }) {
  return (
    <div style={styles.wrap}>
      <div style={styles.title}>
        集めた色
        {imageCount > 0 && (
          <span style={styles.countBadge}>{processedCount}/{imageCount}</span>
        )}
      </div>
      <div style={styles.list}>
        {collectedMeters.map((meter, index) => (
          <div
            key={index}
            style={{
              ...styles.row,
              // 最後に追加されたメーターだけポップインさせる
              animation: index === collectedMeters.length - 1 ? 'popIn 0.5s ease-out' : 'none',
            }}
          >
            {meter.thumbUrl && (
              <span style={{ ...styles.thumb, backgroundImage: `url(${meter.thumbUrl})` }} />
            )}
            <span style={styles.meter}>
              {meter.segments.map((segment, segmentIndex) => (
                <span
                  key={segmentIndex}
                  style={{
                    width: `${segment.widthPercent}%`,
                    backgroundColor: segment.color,
                    height: '100%',
                  }}
                />
              ))}
            </span>
          </div>
        ))}
        {collectedMeters.length === 0 && (
          <span style={styles.placeholder}>スキャンするとここに溜まります</span>
        )}
      </div>
    </div>
  )
}

const styles = {
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    minWidth: 220,
  },
  title: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 13,
    fontWeight: 600,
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
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minHeight: 18,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  thumb: {
    width: 24,
    height: 24,
    borderRadius: 6,
    flexShrink: 0,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    boxShadow: '0 1px 3px var(--color-shadow)',
  },
  meter: {
    display: 'flex',
    flex: 1,
    height: 16,
    borderRadius: 999,
    overflow: 'hidden',
    background: 'var(--color-background-secondary)',
  },
  placeholder: {
    fontSize: 12,
    color: 'var(--color-text-secondary)',
  },
}
