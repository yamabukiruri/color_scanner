import { useCallback, useEffect, useRef, useState } from 'react'
import { COLOR_DEFINITIONS, classifyColor, rgbToHsl } from './color-classifier.js'
import { rgbToLab } from './color-clustering.js'

// Canvas処理用の最大サイズ
const PROCESS_MAX_SIZE = 300
// 同時に画面上に存在できる玉の最大数
const MAX_BALLS_ON_SCREEN = 50
// k-means用に1枚から拾うピクセル数の上限
const MAX_SAMPLES_PER_IMAGE = 1000
// このアルファ値未満のピクセルは透明とみなしてカウントしない
const ALPHA_THRESHOLD = 128

// min〜maxの範囲でランダムな数値を返す
function randomBetween(min, max) {
  return min + Math.random() * (max - min)
}

// 集計データ（個数とRGBの合計）から平均色のCSS文字列を作る
function averageColorOf(stat) {
  if (!stat || stat.count === 0) return 'rgb(0, 0, 0)'
  const red = Math.round(stat.sumRed / stat.count)
  const green = Math.round(stat.sumGreen / stat.count)
  const blue = Math.round(stat.sumBlue / stat.count)
  return `rgb(${red}, ${green}, ${blue})`
}

// 1枚の画像をスキャンして、玉アニメーションと11色メーターを見せるステージ。
// 同じ系統の色は1ブロックにまとめ、その実平均色で表示する。
// scanId が変わると、その時点の imageElement のスキャンを開始する。
export default function ScannerStage({
  imageElement,
  imageUrl,
  displaySize,
  scanId,
  scanDurationMs,
  onComplete,
}) {
  // 各色カテゴリの集計（キー → { count, sumRed, sumGreen, sumBlue }）
  const [colorStats, setColorStats] = useState({})

  const cardRef = useRef(null)
  const imageRef = useRef(null)
  const meterRef = useRef(null)
  const overlayCanvasRef = useRef(null)

  const animationFrameRef = useRef(0)
  const ballsRef = useRef([])
  const statsRef = useRef({})
  const columnsRef = useRef([])
  const sampleLabRef = useRef([])
  const processedWidthRef = useRef(0)
  const lastProcessedColumnRef = useRef(-1)
  const scanStartTimeRef = useRef(0)
  const lastTimestampRef = useRef(0)
  const finalizedRef = useRef(false)
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  // 画像から処理用の縮小ImageDataを作り、列ごとの色情報とk-means用サンプルを構築する
  const buildColumnData = useCallback(() => {
    const element = imageRef.current
    if (!element) return

    const naturalWidth = element.naturalWidth
    const naturalHeight = element.naturalHeight
    const processScale = Math.min(
      PROCESS_MAX_SIZE / naturalWidth,
      PROCESS_MAX_SIZE / naturalHeight,
      1,
    )
    const processWidth = Math.max(1, Math.round(naturalWidth * processScale))
    const processHeight = Math.max(1, Math.round(naturalHeight * processScale))

    const processingCanvas = document.createElement('canvas')
    processingCanvas.width = processWidth
    processingCanvas.height = processHeight
    const processingContext = processingCanvas.getContext('2d', { willReadFrequently: true })
    processingContext.drawImage(element, 0, 0, processWidth, processHeight)
    const imageData = processingContext.getImageData(0, 0, processWidth, processHeight)
    const pixels = imageData.data

    // 列ごとにカテゴリ集計（同系色をまとめる）と玉用の実ピクセル色をまとめる
    const columns = []
    const sampleStep = Math.max(1, Math.floor(processHeight / 10))

    for (let columnIndex = 0; columnIndex < processWidth; columnIndex += 1) {
      const categories = {}
      const sampleColors = []
      for (let rowIndex = 0; rowIndex < processHeight; rowIndex += 1) {
        const pixelOffset = (rowIndex * processWidth + columnIndex) * 4
        // 透明ピクセル（透過部分）はカウントしない
        if (pixels[pixelOffset + 3] < ALPHA_THRESHOLD) continue
        const red = pixels[pixelOffset]
        const green = pixels[pixelOffset + 1]
        const blue = pixels[pixelOffset + 2]
        const colorKey = classifyColor(red, green, blue)

        let stat = categories[colorKey]
        if (!stat) {
          stat = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0 }
          categories[colorKey] = stat
        }
        stat.count += 1
        stat.sumRed += red
        stat.sumGreen += green
        stat.sumBlue += blue

        if (rowIndex % sampleStep === 0) {
          sampleColors.push(`rgb(${red}, ${green}, ${blue})`)
        }
      }
      columns.push({ categories, sampleColors })
    }

    // k-means用のサンプルを等間隔で拾う（再現性のためランダムではなくストライド）
    const totalPixels = processWidth * processHeight
    const sampleStride = Math.max(1, Math.floor(totalPixels / MAX_SAMPLES_PER_IMAGE))
    const sampleLab = []
    for (let pixelIndex = 0; pixelIndex < totalPixels; pixelIndex += sampleStride) {
      const offset = pixelIndex * 4
      // 透明ピクセルはk-meansの素材にも入れない
      if (pixels[offset + 3] < ALPHA_THRESHOLD) continue
      sampleLab.push(rgbToLab(pixels[offset], pixels[offset + 1], pixels[offset + 2]))
    }

    columnsRef.current = columns
    sampleLabRef.current = sampleLab
    processedWidthRef.current = processWidth
  }, [])

  // オーバーレイCanvasの描画（スキャンバーと玉）
  const renderOverlay = useCallback((scanProgress) => {
    const overlayCanvas = overlayCanvasRef.current
    const cardElement = cardRef.current
    const element = imageRef.current
    if (!overlayCanvas || !cardElement || !element) return

    const cardRect = cardElement.getBoundingClientRect()
    const devicePixelRatio = window.devicePixelRatio || 1

    const targetWidth = Math.round(cardRect.width * devicePixelRatio)
    const targetHeight = Math.round(cardRect.height * devicePixelRatio)
    if (overlayCanvas.width !== targetWidth || overlayCanvas.height !== targetHeight) {
      overlayCanvas.width = targetWidth
      overlayCanvas.height = targetHeight
      overlayCanvas.style.width = `${cardRect.width}px`
      overlayCanvas.style.height = `${cardRect.height}px`
    }

    const context = overlayCanvas.getContext('2d')
    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
    context.clearRect(0, 0, cardRect.width, cardRect.height)

    const imageRect = element.getBoundingClientRect()
    const imageLeft = imageRect.left - cardRect.left
    const imageTop = imageRect.top - cardRect.top

    if (scanProgress < 1) {
      const scanX = imageLeft + scanProgress * imageRect.width
      context.fillStyle = 'rgba(255, 255, 255, 0.6)'
      context.fillRect(scanX - 1, imageTop, 2, imageRect.height)
      context.fillStyle = 'rgba(255, 255, 255, 0.25)'
      context.fillRect(scanX - 3, imageTop, 6, imageRect.height)
    }

    const balls = ballsRef.current
    for (let ballIndex = 0; ballIndex < balls.length; ballIndex += 1) {
      const ball = balls[ballIndex]
      context.beginPath()
      context.arc(ball.x, ball.y, ball.size / 2, 0, Math.PI * 2)
      context.fillStyle = ball.color
      context.shadowColor = ball.color
      context.shadowBlur = 6
      context.fill()
    }
    context.shadowBlur = 0
  }, [])

  // 1フレーム分の更新
  const tick = useCallback((timestamp) => {
    const element = imageRef.current
    const cardElement = cardRef.current
    const meterElement = meterRef.current
    if (!element || !cardElement || !meterElement) return

    if (scanStartTimeRef.current === 0) {
      scanStartTimeRef.current = timestamp
      lastTimestampRef.current = timestamp
    }
    const deltaSeconds = Math.min((timestamp - lastTimestampRef.current) / 1000, 0.05)
    lastTimestampRef.current = timestamp

    const elapsed = timestamp - scanStartTimeRef.current
    const scanProgress = Math.min(elapsed / scanDurationMs, 1)

    const processWidth = processedWidthRef.current
    const targetColumn = Math.floor(scanProgress * processWidth)

    const cardRect = cardElement.getBoundingClientRect()
    const imageRect = element.getBoundingClientRect()
    const meterRect = meterElement.getBoundingClientRect()
    const imageLeft = imageRect.left - cardRect.left
    const imageTop = imageRect.top - cardRect.top
    const meterLeft = meterRect.left - cardRect.left
    const meterTop = meterRect.top - cardRect.top

    let countsChanged = false
    while (lastProcessedColumnRef.current < targetColumn - 1) {
      lastProcessedColumnRef.current += 1
      const columnIndex = lastProcessedColumnRef.current
      const column = columnsRef.current[columnIndex]
      if (!column) continue

      // この列のカテゴリ集計（個数＋RGB合計）を全体に反映する
      for (const colorKey in column.categories) {
        const source = column.categories[colorKey]
        let target = statsRef.current[colorKey]
        if (!target) {
          target = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0 }
          statsRef.current[colorKey] = target
        }
        target.count += source.count
        target.sumRed += source.sumRed
        target.sumGreen += source.sumGreen
        target.sumBlue += source.sumBlue
      }
      countsChanged = true

      // 玉を1列あたり2〜4個生成する（透明だけの列は玉を出さない）
      const sampleColors = column.sampleColors
      const ballCount = sampleColors.length === 0 ? 0 : Math.round(randomBetween(2, 4))
      const columnRatio = processWidth > 1 ? columnIndex / (processWidth - 1) : 0
      const originX = imageLeft + columnRatio * imageRect.width
      for (let spawnIndex = 0; spawnIndex < ballCount; spawnIndex += 1) {
        if (ballsRef.current.length >= MAX_BALLS_ON_SCREEN) break
        const ballColor = sampleColors[Math.floor(Math.random() * sampleColors.length)]
        ballsRef.current.push({
          startX: originX,
          startY: imageTop + randomBetween(0.05, 0.95) * imageRect.height,
          x: originX,
          y: imageTop + randomBetween(0.05, 0.95) * imageRect.height,
          progress: 0,
          duration: randomBetween(0.45, 0.7),
          size: randomBetween(6, 10),
          color: ballColor,
        })
      }
    }

    if (countsChanged) {
      const snapshot = {}
      for (const colorKey in statsRef.current) {
        snapshot[colorKey] = { ...statsRef.current[colorKey] }
      }
      setColorStats(snapshot)
    }

    // 玉の位置を更新する（メーター先頭へ向かう曲線移動）
    const meterHeadX = meterLeft + scanProgress * meterRect.width
    const meterHeadY = meterTop + meterRect.height / 2
    const remainingBalls = []
    for (let ballIndex = 0; ballIndex < ballsRef.current.length; ballIndex += 1) {
      const ball = ballsRef.current[ballIndex]
      ball.progress = Math.min(ball.progress + deltaSeconds / ball.duration, 1)
      const easedProgress = ball.progress * ball.progress
      const controlX = (ball.startX + meterHeadX) / 2
      const controlY = Math.min(ball.startY, meterHeadY) - 50
      const inverse = 1 - easedProgress
      ball.x =
        inverse * inverse * ball.startX +
        2 * inverse * easedProgress * controlX +
        easedProgress * easedProgress * meterHeadX
      ball.y =
        inverse * inverse * ball.startY +
        2 * inverse * easedProgress * controlY +
        easedProgress * easedProgress * meterHeadY
      if (ball.progress < 1) {
        remainingBalls.push(ball)
      }
    }
    ballsRef.current = remainingBalls

    renderOverlay(scanProgress)

    // スキャン完了時に、この画像のメーター一式とk-meansサンプルを親へ返す
    if (scanProgress >= 1 && !finalizedRef.current) {
      finalizedRef.current = true
      const stats = statsRef.current
      let totalCount = 0
      for (const colorKey in stats) {
        totalCount += stats[colorKey].count
      }
      const meterSegments = totalCount === 0
        ? []
        : COLOR_DEFINITIONS.filter((definition) => stats[definition.key]?.count > 0).map(
            (definition) => {
              const stat = stats[definition.key]
              const averageRed = Math.round(stat.sumRed / stat.count)
              const averageGreen = Math.round(stat.sumGreen / stat.count)
              const averageBlue = Math.round(stat.sumBlue / stat.count)
              const { hue, lightness } = rgbToHsl(averageRed, averageGreen, averageBlue)
              return {
                color: `rgb(${averageRed}, ${averageGreen}, ${averageBlue})`,
                widthPercent: (stat.count / totalCount) * 100,
                key: definition.key,
                hue,
                lightness,
              }
            },
          )
      onCompleteRef.current?.({
        meterSegments,
        sampleLab: sampleLabRef.current,
      })
    }

    if (scanProgress < 1 || ballsRef.current.length > 0) {
      animationFrameRef.current = requestAnimationFrame(tick)
    }
  }, [renderOverlay, scanDurationMs])

  // scanId が変わったらスキャンを開始する（0は待機中）
  useEffect(() => {
    if (!scanId || !imageElement) return
    cancelAnimationFrame(animationFrameRef.current)
    buildColumnData()
    ballsRef.current = []
    statsRef.current = {}
    lastProcessedColumnRef.current = -1
    scanStartTimeRef.current = 0
    finalizedRef.current = false
    setColorStats({})
    animationFrameRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animationFrameRef.current)
  }, [scanId, imageElement, buildColumnData, tick])

  const totalCount = Object.values(colorStats).reduce((sum, stat) => sum + stat.count, 0)
  const meterWidth = displaySize.width || 480

  return (
    <div ref={cardRef} style={styles.stage}>
      <div
        style={{
          ...styles.imageArea,
          width: displaySize.width,
          height: displaySize.height,
        }}
      >
        <img ref={imageRef} src={imageUrl} alt="スキャン対象" style={styles.image} />
      </div>

      <div ref={meterRef} style={{ ...styles.meter, width: meterWidth }}>
        {COLOR_DEFINITIONS.map((definition) => {
          const stat = colorStats[definition.key]
          if (!stat || stat.count === 0 || totalCount === 0) return null
          const widthPercent = (stat.count / totalCount) * 100
          return (
            <div
              key={definition.key}
              style={{
                width: `${widthPercent}%`,
                backgroundColor: averageColorOf(stat),
                height: '100%',
              }}
            />
          )
        })}
      </div>

      <canvas ref={overlayCanvasRef} style={styles.overlay} />
    </div>
  )
}

const styles = {
  stage: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 16,
  },
  imageArea: {
    position: 'relative',
    borderRadius: 20,
    overflow: 'hidden',
    boxShadow: '0 4px 16px var(--color-shadow)',
  },
  image: {
    display: 'block',
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  meter: {
    display: 'flex',
    height: 28,
    borderRadius: 999,
    overflow: 'hidden',
    background: 'var(--color-background-secondary)',
  },
  overlay: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    zIndex: 10,
  },
}
