import { useCallback, useEffect, useRef, useState } from 'react'
import ScannerStage from './scanner-stage.jsx'
import CollectedMeters from './collected-meters.jsx'
import PalettePanel from './palette-panel.jsx'
import { clusterColors } from './color-clustering.js'
import { resumeAudio, setMuted } from './sound.js'
import { startRecording, stopRecording } from './recorder.js'

// k-meansに渡すサンプル点の上限。画像が増えても処理時間が膨らまないよう間引く。
const MAX_CLUSTER_SAMPLES = 4000

// Lab点群を上限数まで等間隔で間引く（再現性のためストライド）
function subsampleLab(points, maxPoints) {
  if (points.length <= maxPoints) return points
  const stride = Math.ceil(points.length / maxPoints)
  const result = []
  for (let index = 0; index < points.length; index += stride) {
    result.push(points[index])
  }
  return result
}

// 無彩色（色相を持たない）カテゴリ
const NEUTRAL_KEYS = new Set(['white', 'gray', 'black'])

// 「集めた色」メーターに出ている色ブロックを集めて、色相順に並べた帯データを作る。
// 生ピクセルではなく、メーターに実在する色（11分類の平均色）だけを使う。
function buildSpectrumFromMeters(meters) {
  const colored = []
  const neutral = []
  for (const meter of meters) {
    for (const segment of meter.segments) {
      if (NEUTRAL_KEYS.has(segment.key)) {
        neutral.push(segment)
      } else {
        colored.push(segment)
      }
    }
  }
  // 有彩色は色相順、無彩色は明るい順で末尾にまとめる
  colored.sort((first, second) => first.hue - second.hue)
  neutral.sort((first, second) => second.lightness - first.lightness)
  return colored.concat(neutral).map((segment) => ({
    color: segment.color,
    weight: segment.widthPercent,
  }))
}

// 1画像あたりのスキャン時間（標準: 約4秒）
const SCAN_DURATION_MS = 4000
// 画像を1枚スキャンしたあと、集めた色を見せてから次へ進むまでの間
const COLOR_REVEAL_MS = 2000
// ショート（縦長）はテンポ重視で、次の画像へ進む間を短くする
const COLOR_REVEAL_MS_PORTRAIT = 1300
// テーマパレットを1色ずつ確定する間隔
const PALETTE_REVEAL_MS = 250
// 表示画像の最大サイズ（16:9フレーム内に収まる大きさ）
const DISPLAY_MAX_WIDTH = 620
const DISPLAY_MAX_HEIGHT = 380
// 読み込み時にこの最長辺まで縮小して保持する（メモリ削減。表示620・処理300には十分）
const LOAD_MAX_SIZE = 800
// 一括登録できる最大枚数
const MAX_IMAGES = 50
// 抽出色数の選択範囲
const MIN_PALETTE_SIZE = 3
const MAX_PALETTE_SIZE = 10

// 1つのファイルを読み込み、表示寸法込みの画像情報に変換する。
// メモリ削減のため、保持する画像は最長辺LOAD_MAX_SIZEまで縮小したものにする
// （フル解像度の大きな画像を多数抱えるとGCでカクつくため）。
function loadImageFromFile(file) {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const original = new Image()
    original.onload = () => {
      const naturalWidth = original.naturalWidth
      const naturalHeight = original.naturalHeight
      const displayScale = Math.min(
        DISPLAY_MAX_WIDTH / naturalWidth,
        DISPLAY_MAX_HEIGHT / naturalHeight,
        1,
      )
      const name = file.name.replace(/\.[^/.]+$/, '')
      const displayWidth = Math.round(naturalWidth * displayScale)
      const displayHeight = Math.round(naturalHeight * displayScale)

      // 縮小後の画像（element + url）で解決する
      const finalize = (url, element) => {
        resolve({ url, element, name, displayWidth, displayHeight })
      }

      const loadScale = Math.min(LOAD_MAX_SIZE / Math.max(naturalWidth, naturalHeight), 1)
      if (loadScale >= 1) {
        // すでに十分小さいのでそのまま使う
        finalize(objectUrl, original)
        return
      }

      const smallWidth = Math.max(1, Math.round(naturalWidth * loadScale))
      const smallHeight = Math.max(1, Math.round(naturalHeight * loadScale))
      const canvas = document.createElement('canvas')
      canvas.width = smallWidth
      canvas.height = smallHeight
      canvas.getContext('2d').drawImage(original, 0, 0, smallWidth, smallHeight)
      // 透過を保つためPNGで書き出す
      canvas.toBlob((blob) => {
        if (!blob) {
          finalize(objectUrl, original)
          return
        }
        // 元の大きい画像URLは解放してメモリを空ける
        URL.revokeObjectURL(objectUrl)
        const smallUrl = URL.createObjectURL(blob)
        const smallImage = new Image()
        smallImage.onload = () => finalize(smallUrl, smallImage)
        smallImage.src = smallUrl
      }, 'image/png')
    }
    original.src = objectUrl
  })
}

export default function ColorScanner() {
  // idle | ready | scanning | clustering | done
  const [phase, setPhase] = useState('idle')
  const [images, setImages] = useState([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [scanId, setScanId] = useState(0)
  const [collectedMeters, setCollectedMeters] = useState([])
  const [fullPalette, setFullPalette] = useState([])
  const [spectrum, setSpectrum] = useState([])
  const [revealedCount, setRevealedCount] = useState(0)
  const [paletteSize, setPaletteSize] = useState(10)
  const [isDragging, setIsDragging] = useState(false)
  const [isCleanMode, setIsCleanMode] = useState(false)
  const [isSoundOn, setIsSoundOn] = useState(true)
  const [isRecording, setIsRecording] = useState(false)
  // 画面の向き: landscape（16:9・長尺）/ portrait（9:16・ショート）
  const [orientation, setOrientation] = useState('landscape')

  const fileInputRef = useRef(null)
  const frameRef = useRef(null)
  const imagesRef = useRef([])
  const currentIndexRef = useRef(0)
  const collectedRef = useRef([])
  const sampleLabRef = useRef([])
  const paletteSizeRef = useRef(10)
  const orientationRef = useRef('landscape')
  const advanceTimerRef = useRef(0)
  const revealTimerRef = useRef(0)

  paletteSizeRef.current = paletteSize
  orientationRef.current = orientation
  imagesRef.current = images
  currentIndexRef.current = currentIndex

  // タイマーと前の画像URLを後始末する
  const clearTimers = useCallback(() => {
    window.clearTimeout(advanceTimerRef.current)
    window.clearTimeout(revealTimerRef.current)
  }, [])

  // ファイル選択／ドロップで複数画像を読み込む
  const handleFiles = useCallback(async (fileList) => {
    const files = Array.from(fileList)
      .filter((file) => file.type.startsWith('image/'))
      .slice(0, MAX_IMAGES)
    if (files.length === 0) return

    clearTimers()
    // 前の画像のオブジェクトURLを解放する
    imagesRef.current.forEach((image) => URL.revokeObjectURL(image.url))

    const loadedImages = await Promise.all(files.map(loadImageFromFile))

    collectedRef.current = []
    sampleLabRef.current = []
    currentIndexRef.current = 0

    setImages(loadedImages)
    setCollectedMeters([])
    setFullPalette([])
    setSpectrum([])
    setRevealedCount(0)
    setCurrentIndex(0)
    setScanId(0)
    setPhase('ready')
  }, [clearTimers])

  const handleInputChange = useCallback((event) => {
    handleFiles(event.target.files)
    event.target.value = ''
  }, [handleFiles])

  const handleDrop = useCallback((event) => {
    event.preventDefault()
    setIsDragging(false)
    handleFiles(event.dataTransfer.files)
  }, [handleFiles])

  // 全画像のスキャンが終わったらk-meansでパレットを生成し、1色ずつ確定する
  const startClustering = useCallback(() => {
    setPhase('clustering')
    // 整理前の帯は「集めた色」に出ている色だけで作る
    setSpectrum(buildSpectrumFromMeters(collectedRef.current))
    setFullPalette([])
    setRevealedCount(0)

    // 重いk-meansは遷移アニメをブロックしないよう、遷移が始まってから実行する。
    // サンプルは上限まで間引いてあるので、画像が多くても処理時間は一定。
    revealTimerRef.current = window.setTimeout(() => {
      const samples = subsampleLab(sampleLabRef.current, MAX_CLUSTER_SAMPLES)
      const palette = clusterColors(samples, paletteSizeRef.current)
      setFullPalette(palette)

      let revealed = 0
      const revealNext = () => {
        revealed += 1
        setRevealedCount(revealed)
        if (revealed < palette.length) {
          revealTimerRef.current = window.setTimeout(revealNext, PALETTE_REVEAL_MS)
        } else {
          setPhase('done')
        }
      }
      revealTimerRef.current = window.setTimeout(revealNext, PALETTE_REVEAL_MS)
    }, 100)
  }, [])

  // 1枚のスキャンが完了したときに呼ばれる
  const handleStageComplete = useCallback((result) => {
    // この画像のメーターを「集めた色」に積み上げる（サムネイル付き）
    const currentImage = imagesRef.current[currentIndexRef.current]
    collectedRef.current = [
      ...collectedRef.current,
      { segments: result.meterSegments, thumbUrl: currentImage?.url },
    ]
    setCollectedMeters(collectedRef.current)
    // k-means用のサンプルを蓄積する
    sampleLabRef.current = sampleLabRef.current.concat(result.sampleLab)

    // 追加した色をしばらく見せてから次の画像へ進む（ショートはテンポ重視で短く）
    const revealPause =
      orientationRef.current === 'portrait' ? COLOR_REVEAL_MS_PORTRAIT : COLOR_REVEAL_MS
    advanceTimerRef.current = window.setTimeout(() => {
      const nextIndex = currentIndexRef.current + 1
      if (nextIndex < imagesRef.current.length) {
        currentIndexRef.current = nextIndex
        setCurrentIndex(nextIndex)
        setScanId((id) => id + 1)
      } else {
        startClustering()
      }
    }, revealPause)
  }, [startClustering])

  // スキャン開始（最初から）
  const startScan = useCallback(() => {
    if (images.length === 0) return
    // ユーザー操作のタイミングで音を出せる状態にする
    resumeAudio()
    clearTimers()
    collectedRef.current = []
    sampleLabRef.current = []
    currentIndexRef.current = 0

    setCollectedMeters([])
    setFullPalette([])
    setSpectrum([])
    setRevealedCount(0)
    setCurrentIndex(0)
    setPhase('scanning')
    setScanId((id) => id + 1)
  }, [images.length, clearTimers])

  // アンマウント時にタイマーを止める
  useEffect(() => {
    return () => clearTimers()
  }, [clearTimers])

  // キーボードショートカット
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'c' || event.key === 'C') {
        setIsCleanMode((previous) => !previous)
        return
      }
      if (event.key === 'm' || event.key === 'M') {
        setIsSoundOn((previous) => {
          setMuted(previous)
          return !previous
        })
        return
      }
      if (event.key === ' ' && (phase === 'ready' || phase === 'done')) {
        event.preventDefault()
        startScan()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [phase, startScan])

  const currentImage = images[currentIndex]
  const processedCount = collectedMeters.length
  const overallProgress = images.length > 0 ? (processedCount / images.length) * 100 : 0
  const revealedPalette = fullPalette.slice(0, revealedCount)
  // スキャン完了後（クラスタリング・結果表示）は結果スライドへ遷移する
  const showResults = phase === 'clustering' || phase === 'done'
  const isPortrait = orientation === 'portrait'

  const openFileDialog = () => fileInputRef.current?.click()

  // 録画の開始/停止（停止時にwebmがダウンロードされる）
  const toggleRecording = async () => {
    if (isRecording) {
      stopRecording()
      return
    }
    try {
      // スライド枠（frame）の範囲だけを録画する
      await startRecording(() => setIsRecording(false), frameRef.current)
      setIsRecording(true)
    } catch {
      // ユーザーが共有をキャンセルした等
      setIsRecording(false)
    }
  }

  return (
    <div style={{ ...styles.page, ...(isPortrait ? styles.pagePortrait : null) }}>
      {!isCleanMode && (
        <div style={styles.header}>
          <h1 style={{ ...styles.title, ...(isPortrait ? styles.titlePortrait : null) }}>Color Scanner</h1>
        </div>
      )}

      {phase === 'idle' ? (
        <button
          type="button"
          onClick={openFileDialog}
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          style={{
            ...styles.dropZone,
            ...(isDragging ? styles.dropZoneActive : null),
          }}
        >
          <span style={styles.dropIcon}>＋</span>
          <span style={styles.dropText}>
            クリックまたはドラッグ＆ドロップで画像を選択（複数可・最大{MAX_IMAGES}枚）
          </span>
        </button>
      ) : (
        <div ref={frameRef} style={{ ...styles.frame, ...(isPortrait ? styles.framePortrait : styles.frameLandscape) }}>
          {/* スライドA: スキャン中（画像読み取り＋集めた色） */}
          <div
            style={{
              ...styles.slide,
              // 縦長は下と右にSNSのUIが被るので、その分を余白で避ける
              padding: isPortrait ? '120px 16px 120px' : 40,
              ...(showResults ? styles.slideHiddenLeft : styles.slideActive),
            }}
          >
            <div
              style={{
                ...styles.scanSlide,
                flexDirection: isPortrait ? 'column' : 'row',
                gap: isPortrait ? 24 : 40,
                // 縦長は上揃え＋高さ固定にして、集めた色が増えても画像が動かないように
                justifyContent: isPortrait ? 'flex-start' : 'center',
                height: isPortrait ? '100%' : 'auto',
              }}
            >
              <div style={{ ...styles.stageWrap, width: currentImage?.displayWidth || DISPLAY_MAX_WIDTH }}>
                {currentImage && (
                  <ScannerStage
                    imageElement={currentImage.element}
                    imageUrl={currentImage.url}
                    imageName={currentImage.name}
                    displaySize={{
                      width: currentImage.displayWidth,
                      height: currentImage.displayHeight,
                    }}
                    scanId={scanId}
                    scanDurationMs={SCAN_DURATION_MS}
                    onComplete={handleStageComplete}
                  />
                )}
              </div>

              <CollectedMeters
                imageCount={images.length}
                processedCount={processedCount}
                collectedMeters={collectedMeters}
              />
            </div>
          </div>

          {/* スライドB: 結果（左に全画像・右にテーマパレット） */}
          <div
            style={{
              ...styles.slide,
              // 縦長は下と右にSNSのUIが被るので、その分を余白で避ける
              padding: isPortrait ? '120px 16px 120px' : 40,
              ...(showResults ? styles.slideActive : styles.slideHiddenRight),
            }}
          >
            {/* 縦長はパレットを上に（column-reverseで画像が下）・上詰め */}
            <div
              style={{
                ...styles.resultSlide,
                flexDirection: isPortrait ? 'column-reverse' : 'row',
                justifyContent: isPortrait ? 'flex-end' : 'center',
                gap: isPortrait ? 48 : 100,
              }}
            >
              {/* 左（縦長では下）: スキャンした全画像 */}
              <div style={styles.allImagesGrid}>
                {images.map((image) => (
                  <div
                    key={image.url}
                    style={{ ...styles.resultThumb, backgroundImage: `url(${image.url})` }}
                  />
                ))}
              </div>

              {/* 右（縦長では上）: テーマパレット */}
              <PalettePanel
                spectrum={spectrum}
                isClustering={phase === 'clustering'}
                revealedPalette={revealedPalette}
                paletteSize={paletteSize}
                isPortrait={isPortrait}
              />
            </div>
          </div>
        </div>
      )}

      {/* 進捗・サムネイル一覧は frame の外（動画に映さない運用） */}
      {phase !== 'idle' && !showResults && images.length > 1 && (
        <div style={styles.monitor}>
          <div style={styles.progressRow}>
            <span style={styles.progressLabel}>
              {phase === 'scanning'
                ? `処理中: ${Math.min(processedCount + 1, images.length)}/${images.length}枚`
                : `${processedCount}/${images.length}枚`}
            </span>
            <div style={styles.progressTrack}>
              <div style={{ ...styles.progressFill, width: `${overallProgress}%` }} />
            </div>
          </div>
          <div style={styles.thumbnailRow}>
            {images.map((image, index) => (
              <div
                key={image.url}
                style={{
                  ...styles.thumbnail,
                  backgroundImage: `url(${image.url})`,
                  ...(index === currentIndex && phase === 'scanning'
                    ? styles.thumbnailActive
                    : null),
                  opacity: index < processedCount ? 1 : index === currentIndex ? 1 : 0.4,
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* 操作エリア（クリーン表示モードでは隠す） */}
      {!isCleanMode && phase !== 'idle' && (
        <div style={styles.actions}>
          {phase === 'ready' && (
            <>
              <div style={styles.sizeControl}>
                <span style={styles.sizeLabel}>抽出色数</span>
                <input
                  type="range"
                  min={MIN_PALETTE_SIZE}
                  max={MAX_PALETTE_SIZE}
                  value={paletteSize}
                  onChange={(event) => setPaletteSize(Number(event.target.value))}
                />
                <span style={styles.sizeValue}>{paletteSize}色</span>
              </div>
              <button type="button" onClick={startScan} style={styles.primaryButton}>
                スキャン開始
              </button>
            </>
          )}
          {phase === 'scanning' && <span style={styles.scanningText}>スキャン中…</span>}
          {phase === 'done' && (
            <>
              <button type="button" onClick={startScan} style={styles.primaryButton}>
                もう一度
              </button>
              <button type="button" onClick={openFileDialog} style={styles.secondaryButton}>
                別の画像を選ぶ
              </button>
            </>
          )}
        </div>
      )}

      {!isCleanMode && (
        <div style={styles.cornerToggles}>
          <button
            type="button"
            onClick={toggleRecording}
            style={{ ...styles.cornerButton, ...(isRecording ? styles.recordingButton : null) }}
            title="画面を音声つきで録画（停止でwebmをダウンロード）"
          >
            {isRecording ? '■ 録画停止' : '● 録画'}
          </button>
          <button
            type="button"
            onClick={() => setOrientation((previous) => (previous === 'portrait' ? 'landscape' : 'portrait'))}
            style={styles.cornerButton}
            title="動画の向きを切り替え（横長16:9 / 縦長9:16）"
          >
            {isPortrait ? '縦長 9:16' : '横長 16:9'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMuted(isSoundOn)
              setIsSoundOn((previous) => !previous)
            }}
            style={styles.cornerButton}
            title="ぽこぽこ音のオン/オフ（Mキー）"
          >
            {isSoundOn ? '🔊 音 ON (M)' : '🔇 音 OFF (M)'}
          </button>
          <button
            type="button"
            onClick={() => setIsCleanMode(true)}
            style={styles.cornerButton}
            title="説明やボタンを隠して録画向けの表示にします（Cキー）"
          >
            クリーン表示 (C)
          </button>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleInputChange}
        style={{ display: 'none' }}
      />
    </div>
  )
}

const styles = {
  page: {
    position: 'relative',
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 24,
    padding: '32px 32px 80px',
  },
  pagePortrait: {
    // 縦長（スマホ）は上のスペースを小さく
    gap: 10,
    padding: '10px 12px 24px',
  },
  header: {
    textAlign: 'center',
  },
  title: {
    margin: 0,
    fontSize: 28,
    fontWeight: 700,
    letterSpacing: '0.02em',
  },
  titlePortrait: {
    fontSize: 18,
  },
  subtitle: {
    margin: '8px 0 0',
    fontSize: 14,
    color: 'var(--color-text-secondary)',
  },
  frame: {
    // ガラス調の半透明フレーム。向きで縦横比が変わる。
    position: 'relative',
    width: '100%',
    borderRadius: 32,
    overflow: 'hidden',
    background: 'var(--color-surface)',
    backdropFilter: 'blur(24px)',
    WebkitBackdropFilter: 'blur(24px)',
    border: '1px solid var(--glass-border)',
    boxShadow: '0 20px 60px var(--color-shadow)',
  },
  frameLandscape: {
    // 長尺（16:9）
    maxWidth: 1280,
    aspectRatio: '16 / 9',
  },
  framePortrait: {
    // ショート（9:16）。縦長は高さ基準で収める
    maxWidth: 'min(430px, 90vw)',
    aspectRatio: '9 / 16',
    maxHeight: 'calc(100vh - 120px)',
  },
  slide: {
    // 各スライドはフレーム全面に重ね、遷移はopacityとスライドで行う
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
    transition: 'opacity 0.6s ease, transform 0.6s ease',
  },
  slideActive: {
    opacity: 1,
    transform: 'translateX(0)',
  },
  slideHiddenLeft: {
    opacity: 0,
    transform: 'translateX(-48px)',
    pointerEvents: 'none',
  },
  slideHiddenRight: {
    opacity: 0,
    transform: 'translateX(48px)',
    pointerEvents: 'none',
  },
  scanSlide: {
    display: 'flex',
    gap: 40,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  resultSlide: {
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  },
  allImagesGrid: {
    // 左: スキャンした全画像をグリッドで（内容サイズ・4列固定）
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 64px)',
    gap: 6,
    alignContent: 'center',
    maxHeight: '100%',
  },
  resultThumb: {
    aspectRatio: '1 / 1',
    borderRadius: 10,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    boxShadow: '0 2px 8px var(--color-shadow)',
  },
  stageWrap: {
    // 画像幅に揃える。縦長フレームでは枠に収まるよう縮む
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    alignItems: 'center',
    maxWidth: '100%',
  },
  dropZone: {
    width: DISPLAY_MAX_WIDTH,
    height: DISPLAY_MAX_HEIGHT,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    border: '2px dashed var(--color-accent)',
    borderRadius: 28,
    background: 'var(--color-surface)',
    backdropFilter: 'blur(24px)',
    WebkitBackdropFilter: 'blur(24px)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    transition: 'border-color 0.2s, background 0.2s, transform 0.2s',
    font: 'inherit',
    boxShadow: '0 20px 60px var(--color-shadow)',
    padding: 24,
    textAlign: 'center',
  },
  dropZoneActive: {
    borderColor: 'var(--color-accent)',
    transform: 'scale(1.01)',
  },
  dropIcon: {
    fontSize: 40,
    lineHeight: 1,
    color: 'var(--color-accent)',
  },
  dropText: {
    fontSize: 14,
  },
  progressRow: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  progressLabel: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--color-text)',
    whiteSpace: 'nowrap',
  },
  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 999,
    background: 'var(--color-background-secondary)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    background: 'var(--color-accent)',
    transition: 'width 0.3s ease-out',
  },
  monitor: {
    // frameの外に置く操作モニター（進捗・サムネイル）。録画には含めない想定。
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    width: '100%',
    maxWidth: 1280,
  },
  thumbnailRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'center',
    width: '100%',
  },
  thumbnail: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    transition: 'opacity 0.3s, outline 0.2s',
  },
  thumbnailActive: {
    outline: '2px solid var(--color-accent)',
    outlineOffset: 2,
  },
  actions: {
    minHeight: 44,
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  sizeControl: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  sizeLabel: {
    fontSize: 13,
    color: 'var(--color-text-secondary)',
  },
  sizeValue: {
    fontSize: 13,
    fontWeight: 600,
    minWidth: 32,
  },
  primaryButton: {
    padding: '12px 34px',
    fontSize: 15,
    fontWeight: 700,
    color: '#ffffff',
    background: 'linear-gradient(135deg, #8ad6ec, #5fc2dd)',
    border: '1px solid rgba(255, 255, 255, 0.6)',
    borderRadius: 999,
    cursor: 'pointer',
    boxShadow: '0 8px 22px rgba(95, 194, 221, 0.4)',
    font: 'inherit',
  },
  secondaryButton: {
    padding: '12px 28px',
    fontSize: 15,
    fontWeight: 600,
    color: 'var(--color-text)',
    background: 'var(--color-surface)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    border: '1px solid var(--glass-border)',
    borderRadius: 999,
    cursor: 'pointer',
    font: 'inherit',
  },
  scanningText: {
    fontSize: 15,
    color: 'var(--color-text-secondary)',
  },
  cornerToggles: {
    position: 'fixed',
    right: 16,
    bottom: 16,
    display: 'flex',
    gap: 8,
  },
  cornerButton: {
    padding: '6px 14px',
    fontSize: 12,
    color: 'var(--color-text-secondary)',
    background: 'var(--color-surface)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    border: '1px solid var(--glass-border)',
    borderRadius: 999,
    cursor: 'pointer',
    opacity: 0.85,
    font: 'inherit',
  },
  recordingButton: {
    color: '#ffffff',
    background: '#e24b4a',
    border: '1px solid rgba(255,255,255,0.6)',
    opacity: 1,
  },
}
