import { useCallback, useEffect, useRef, useState } from 'react'
import { COLOR_DEFINITIONS, classifyColor, rgbToHsl } from './color-classifier.js'
import { rgbToLab } from './color-clustering.js'
import { playPop } from './sound.js'

// ポップ音を鳴らす最小間隔（ミリ秒）。鳴りすぎてうるさくならないよう間引く。
const POP_MIN_INTERVAL_MS = 70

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

// RGBを粗いビン（各チャンネル32段階）に量子化したキー。同系色をまとめて数える。
function quantizeBinKey(red, green, blue) {
  return ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3)
}

// 代表色を返す。狙いは「平均（≒写真全体の色）に最も近い“実在の色”」。
// 平均そのものは存在しない中間色になりうるので、平均に一番近い実在ビンの色を採用する。
function representativeColorRgb(stat) {
  if (!stat || stat.count === 0) return [0, 0, 0]
  const averageRed = stat.sumRed / stat.count
  const averageGreen = stat.sumGreen / stat.count
  const averageBlue = stat.sumBlue / stat.count

  let bestColor = [Math.round(averageRed), Math.round(averageGreen), Math.round(averageBlue)]
  let bestDistance = Infinity
  for (const binKey in stat.bins) {
    const bin = stat.bins[binKey]
    const red = bin.sumRed / bin.count
    const green = bin.sumGreen / bin.count
    const blue = bin.sumBlue / bin.count
    const distance =
      (red - averageRed) * (red - averageRed) +
      (green - averageGreen) * (green - averageGreen) +
      (blue - averageBlue) * (blue - averageBlue)
    if (distance < bestDistance) {
      bestDistance = distance
      bestColor = [Math.round(red), Math.round(green), Math.round(blue)]
    }
  }
  return bestColor
}

// 代表色をCSS文字列で返す
function representativeColorOf(stat) {
  const [red, green, blue] = representativeColorRgb(stat)
  return `rgb(${red}, ${green}, ${blue})`
}

// 1枚の画像をスキャンして、玉アニメーションと11色メーターを見せるステージ。
// 同じ系統の色は1ブロックにまとめ、その実平均色で表示する。
// scanId が変わると、その時点の imageElement のスキャンを開始する。
export default function ScannerStage({
  imageElement,
  imageUrl,
  imageName,
  displaySize,
  scanId,
  scanDurationMs,
  onComplete,
}) {
  // 表示用の集計（キー → { count, color }）。colorは平均ではなく最頻色（実在色）。
  const [colorStats, setColorStats] = useState({})
  // 1つ目の玉がメーターに着地したか。着地するまでメーターは空にしておく。
  const [hasBallLanded, setHasBallLanded] = useState(false)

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
  const lastPopTimeRef = useRef(0)
  const hasBallLandedRef = useRef(false)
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
          stat = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0, bins: {} }
          categories[colorKey] = stat
        }
        stat.count += 1
        stat.sumRed += red
        stat.sumGreen += green
        stat.sumBlue += blue
        // ビンごとにも集計（平均に近い「実在の色」を選ぶため）
        const binKey = quantizeBinKey(red, green, blue)
        let bin = stat.bins[binKey]
        if (!bin) {
          bin = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0 }
          stat.bins[binKey] = bin
        }
        bin.count += 1
        bin.sumRed += red
        bin.sumGreen += green
        bin.sumBlue += blue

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

    // 玉はフラットに塗る（Canvasのぼかし影は重いので使わない）
    const balls = ballsRef.current
    for (let ballIndex = 0; ballIndex < balls.length; ballIndex += 1) {
      const ball = balls[ballIndex]
      context.beginPath()
      context.arc(ball.x, ball.y, ball.size / 2, 0, Math.PI * 2)
      context.fillStyle = ball.color
      context.fill()
    }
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
    let ballLandedThisFrame = false
    while (lastProcessedColumnRef.current < targetColumn - 1) {
      lastProcessedColumnRef.current += 1
      const columnIndex = lastProcessedColumnRef.current
      const column = columnsRef.current[columnIndex]
      if (!column) continue

      // この列のカテゴリ集計（個数＋RGB合計＋ビン）を全体に反映する
      for (const colorKey in column.categories) {
        const source = column.categories[colorKey]
        let target = statsRef.current[colorKey]
        if (!target) {
          target = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0, bins: {} }
          statsRef.current[colorKey] = target
        }
        target.count += source.count
        target.sumRed += source.sumRed
        target.sumGreen += source.sumGreen
        target.sumBlue += source.sumBlue
        for (const binKey in source.bins) {
          const sourceBin = source.bins[binKey]
          let targetBin = target.bins[binKey]
          if (!targetBin) {
            targetBin = { count: 0, sumRed: 0, sumGreen: 0, sumBlue: 0 }
            target.bins[binKey] = targetBin
          }
          targetBin.count += sourceBin.count
          targetBin.sumRed += sourceBin.sumRed
          targetBin.sumGreen += sourceBin.sumGreen
          targetBin.sumBlue += sourceBin.sumBlue
        }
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
      // 表示用に「個数」と「最頻色」だけを取り出したスナップショットを作る
      const snapshot = {}
      for (const colorKey in statsRef.current) {
        const stat = statsRef.current[colorKey]
        snapshot[colorKey] = { count: stat.count, color: representativeColorOf(stat) }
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
      } else {
        // 玉がメーターに着地した
        ballLandedThisFrame = true
      }
    }
    ballsRef.current = remainingBalls

    // 玉がメーターに入ったフレームで「ぽこ」音を鳴らす（間引きして鳴りすぎを防ぐ）。
    // スキャン完了後（画像の間）は玉が落ち切るまで無音にして、音が鳴り続けないようにする。
    if (
      ballLandedThisFrame &&
      scanProgress < 1 &&
      timestamp - lastPopTimeRef.current >= POP_MIN_INTERVAL_MS
    ) {
      lastPopTimeRef.current = timestamp
      playPop()
    }

    // 1つ目の玉が着地したらメーターを出し始める
    if (ballLandedThisFrame && !hasBallLandedRef.current) {
      hasBallLandedRef.current = true
      setHasBallLanded(true)
    }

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
              // 平均に最も近い「実在の色」を代表色にする
              const [repRed, repGreen, repBlue] = representativeColorRgb(stat)
              const { hue, lightness } = rgbToHsl(repRed, repGreen, repBlue)
              return {
                color: `rgb(${repRed}, ${repGreen}, ${repBlue})`,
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
    lastPopTimeRef.current = 0
    hasBallLandedRef.current = false
    finalizedRef.current = false
    setColorStats({})
    setHasBallLanded(false)
    animationFrameRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animationFrameRef.current)
  }, [scanId, imageElement, buildColumnData, tick])

  const totalCount = Object.values(colorStats).reduce((sum, stat) => sum + stat.count, 0)
  // 画像のアスペクト比（枠幅に合わせて高さを決める）
  const imageAspect = `${displaySize.width || 1} / ${displaySize.height || 1}`
  // 画像の最大幅（横長では実寸まで、縦長フレームでは枠に追従）
  const maxImageWidth = displaySize.width || 480

  return (
    <div ref={cardRef} style={styles.stage}>
      <div style={{ ...styles.imageBlock, maxWidth: maxImageWidth }}>
        {/* 色抽出中、画像の名前を画像の上に大きく表示 */}
        {imageName && <div style={styles.nameTitle}>{imageName}</div>}
        <div style={{ ...styles.imageArea, aspectRatio: imageAspect }}>
          <img ref={imageRef} src={imageUrl} alt="スキャン対象" style={styles.image} />
        </div>
      </div>

      <div ref={meterRef} style={{ ...styles.meter, maxWidth: maxImageWidth }}>
        {/* 1つ目の玉が着地するまでメーターは空（背景のみ） */}
        {hasBallLanded && COLOR_DEFINITIONS.map((definition) => {
          const stat = colorStats[definition.key]
          if (!stat || stat.count === 0 || totalCount === 0) return null
          const widthPercent = (stat.count / totalCount) * 100
          return (
            <div
              key={definition.key}
              style={{
                width: `${widthPercent}%`,
                backgroundColor: stat.color,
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
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    // 写真とメーターの距離（玉が飛ぶ距離）
    gap: 56,
  },
  imageArea: {
    position: 'relative',
    width: '100%',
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
  imageBlock: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 14,
  },
  nameTitle: {
    fontSize: 30,
    fontWeight: 700,
    color: 'var(--color-text)',
    letterSpacing: '0.02em',
    textAlign: 'center',
  },
  meter: {
    width: '100%',
    display: 'flex',
    height: 28,
    borderRadius: 999,
    overflow: 'hidden',
    background: 'rgba(255, 255, 255, 0.45)',
    backdropFilter: 'blur(8px)',
    WebkitBackdropFilter: 'blur(8px)',
    // 何も入っていなくても位置がわかるよう、ソフトな枠
    border: '1px solid var(--color-border)',
    boxShadow: 'inset 0 1px 3px var(--color-shadow)',
  },
  overlay: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    zIndex: 10,
  },
}
