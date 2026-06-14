// 複数画像から集めたピクセルをLab色空間でk-meansクラスタリングし、
// テーマパレットを生成するためのモジュール。
// 録画の撮り直しでも同じ結果が出るよう、初期化は固定シードのk-means++で行う。

// 固定シードの擬似乱数生成器（mulberry32）。同じシードなら毎回同じ列を返す。
export function createSeededRandom(seed) {
  let state = seed >>> 0
  return function next() {
    state += 0x6d2b79f5
    let result = state
    result = Math.imul(result ^ (result >>> 15), result | 1)
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61)
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296
  }
}

// sRGBの1チャンネル（0〜1）を線形RGBへ変換する
function channelToLinear(channel) {
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4)
}

// 線形RGBの1チャンネル（0〜1）をsRGBへ戻す
function linearToChannel(linear) {
  const clamped = Math.min(Math.max(linear, 0), 1)
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

// XYZ→Lab変換で使う非線形関数
function pivotXyz(value) {
  return value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116
}

// Lab→XYZ変換で使う逆関数
function unpivotXyz(value) {
  const cubed = value * value * value
  return cubed > 0.008856 ? cubed : (value - 16 / 116) / 7.787
}

// D65基準白色点
const REFERENCE_WHITE = { x: 95.047, y: 100.0, z: 108.883 }

// RGB（0〜255）をLab（[L, a, b]）へ変換する
export function rgbToLab(red, green, blue) {
  const linearRed = channelToLinear(red / 255)
  const linearGreen = channelToLinear(green / 255)
  const linearBlue = channelToLinear(blue / 255)

  // 線形RGB→XYZ（sRGB/D65の変換行列）
  const x = (linearRed * 0.4124 + linearGreen * 0.3576 + linearBlue * 0.1805) * 100
  const y = (linearRed * 0.2126 + linearGreen * 0.7152 + linearBlue * 0.0722) * 100
  const z = (linearRed * 0.0193 + linearGreen * 0.1192 + linearBlue * 0.9505) * 100

  const pivotX = pivotXyz(x / REFERENCE_WHITE.x)
  const pivotY = pivotXyz(y / REFERENCE_WHITE.y)
  const pivotZ = pivotXyz(z / REFERENCE_WHITE.z)

  return [
    116 * pivotY - 16,
    500 * (pivotX - pivotY),
    200 * (pivotY - pivotZ),
  ]
}

// Lab（[L, a, b]）をRGB（0〜255）へ戻す
export function labToRgb([lightness, greenRed, blueYellow]) {
  const pivotY = (lightness + 16) / 116
  const pivotX = greenRed / 500 + pivotY
  const pivotZ = pivotY - blueYellow / 200

  const x = unpivotXyz(pivotX) * REFERENCE_WHITE.x
  const y = unpivotXyz(pivotY) * REFERENCE_WHITE.y
  const z = unpivotXyz(pivotZ) * REFERENCE_WHITE.z

  // XYZ→線形RGB
  const linearRed = (x * 0.032406 + y * -0.015372 + z * -0.004986)
  const linearGreen = (x * -0.009689 + y * 0.018758 + z * 0.000415)
  const linearBlue = (x * 0.000557 + y * -0.002040 + z * 0.010570)

  return [
    Math.round(linearToChannel(linearRed) * 255),
    Math.round(linearToChannel(linearGreen) * 255),
    Math.round(linearToChannel(linearBlue) * 255),
  ]
}

// RGB（0〜255）をHEX文字列へ変換する
export function rgbToHex(red, green, blue) {
  const toHexPair = (value) => Math.min(Math.max(value, 0), 255).toString(16).padStart(2, '0')
  return `#${toHexPair(red)}${toHexPair(green)}${toHexPair(blue)}`.toUpperCase()
}

// 2つのLab点のユークリッド距離の2乗
function squaredLabDistance(pointA, pointB) {
  const deltaL = pointA[0] - pointB[0]
  const deltaA = pointA[1] - pointB[1]
  const deltaB = pointA[2] - pointB[2]
  return deltaL * deltaL + deltaA * deltaA + deltaB * deltaB
}

// k-means++で初期クラスタ中心を選ぶ
function initializeCentroids(points, clusterCount, random) {
  const centroids = []
  // 最初の1点はランダムに選ぶ
  centroids.push(points[Math.floor(random() * points.length)].slice())

  while (centroids.length < clusterCount) {
    // 各点について最寄り中心までの距離の2乗を求める
    const distances = points.map((point) => {
      let nearest = Infinity
      for (let centroidIndex = 0; centroidIndex < centroids.length; centroidIndex += 1) {
        const distance = squaredLabDistance(point, centroids[centroidIndex])
        if (distance < nearest) nearest = distance
      }
      return nearest
    })

    // 距離の2乗に比例した確率で次の中心を選ぶ（k-means++）
    const totalDistance = distances.reduce((sum, distance) => sum + distance, 0)
    let threshold = random() * totalDistance
    let chosenIndex = 0
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      threshold -= distances[pointIndex]
      if (threshold <= 0) {
        chosenIndex = pointIndex
        break
      }
    }
    centroids.push(points[chosenIndex].slice())
  }

  return centroids
}

// Lab点群をk-meansでクラスタリングする。
// points: [[L, a, b], ...] / clusterCount: 抽出色数 / seed: 再現性のための固定シード。
// 戻り値: [{ lab, rgb, hex, size }] を size（割合）の大きい順にしたもの。
export function clusterColors(points, clusterCount, seed = 20240613) {
  if (points.length === 0) return []
  const effectiveClusterCount = Math.min(clusterCount, points.length)
  const random = createSeededRandom(seed)
  let centroids = initializeCentroids(points, effectiveClusterCount, random)
  let assignments = new Array(points.length).fill(0)

  const MAX_ITERATIONS = 20
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    let changed = false

    // 割り当てステップ: 各点を最寄りの中心へ
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      let nearestCentroid = 0
      let nearestDistance = Infinity
      for (let centroidIndex = 0; centroidIndex < centroids.length; centroidIndex += 1) {
        const distance = squaredLabDistance(points[pointIndex], centroids[centroidIndex])
        if (distance < nearestDistance) {
          nearestDistance = distance
          nearestCentroid = centroidIndex
        }
      }
      if (assignments[pointIndex] !== nearestCentroid) {
        assignments[pointIndex] = nearestCentroid
        changed = true
      }
    }

    // 更新ステップ: 各中心をクラスタの平均位置へ
    const sums = centroids.map(() => ({ l: 0, a: 0, b: 0, count: 0 }))
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const cluster = sums[assignments[pointIndex]]
      cluster.l += points[pointIndex][0]
      cluster.a += points[pointIndex][1]
      cluster.b += points[pointIndex][2]
      cluster.count += 1
    }

    for (let centroidIndex = 0; centroidIndex < centroids.length; centroidIndex += 1) {
      const cluster = sums[centroidIndex]
      if (cluster.count === 0) {
        // 空クラスタは、自分の中心から最も遠い点を新しい中心にして救済する
        let farthestIndex = 0
        let farthestDistance = -1
        for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
          const distance = squaredLabDistance(points[pointIndex], centroids[assignments[pointIndex]])
          if (distance > farthestDistance) {
            farthestDistance = distance
            farthestIndex = pointIndex
          }
        }
        centroids[centroidIndex] = points[farthestIndex].slice()
        changed = true
      } else {
        centroids[centroidIndex] = [
          cluster.l / cluster.count,
          cluster.a / cluster.count,
          cluster.b / cluster.count,
        ]
      }
    }

    // 割り当てが変わらなければ収束
    if (!changed) break
  }

  // 各クラスタのサイズ（割合計算用）と、中心に最も近い実在点（medoid）を求める。
  // 代表色は中心（平均）ではなく medoid を使うので、必ず写真に存在する色になる。
  const clusterSizes = centroids.map(() => 0)
  const medoidPoint = centroids.map(() => null)
  const medoidDistance = centroids.map(() => Infinity)
  for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
    const clusterIndex = assignments[pointIndex]
    clusterSizes[clusterIndex] += 1
    const distance = squaredLabDistance(points[pointIndex], centroids[clusterIndex])
    if (distance < medoidDistance[clusterIndex]) {
      medoidDistance[clusterIndex] = distance
      medoidPoint[clusterIndex] = points[pointIndex]
    }
  }

  const palette = centroids.map((centroidLab, centroidIndex) => {
    // 点が割り当てられていれば medoid、無ければ中心にフォールバック
    const representativeLab = medoidPoint[centroidIndex] || centroidLab
    const rgb = labToRgb(representativeLab)
    return {
      lab: representativeLab,
      rgb,
      hex: rgbToHex(rgb[0], rgb[1], rgb[2]),
      size: clusterSizes[centroidIndex],
    }
  })

  // 割合の大きい順に並べる
  palette.sort((first, second) => second.size - first.size)
  return palette
}
