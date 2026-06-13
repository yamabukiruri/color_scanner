// 11色の分類定義（キー・表示名・HEX）
export const COLOR_DEFINITIONS = [
  { key: 'red', label: 'レッド', hex: '#E24B4A' },
  { key: 'orange', label: 'オレンジ', hex: '#EF9F27' },
  { key: 'yellow', label: 'イエロー', hex: '#F5C842' },
  { key: 'green', label: 'グリーン', hex: '#639922' },
  { key: 'cyan', label: 'シアン', hex: '#1D9E75' },
  { key: 'blue', label: 'ブルー', hex: '#378ADD' },
  { key: 'purple', label: 'パープル', hex: '#7F77DD' },
  { key: 'pink', label: 'ピンク', hex: '#D4537E' },
  { key: 'white', label: 'ホワイト', hex: '#F8F9FA' },
  { key: 'gray', label: 'グレー', hex: '#888780' },
  { key: 'black', label: 'ブラック', hex: '#444441' },
]

// キーからHEXを引くためのマップ
export const COLOR_HEX_BY_KEY = COLOR_DEFINITIONS.reduce((accumulator, definition) => {
  accumulator[definition.key] = definition.hex
  return accumulator
}, {})

// キーから表示名を引くためのマップ
export const COLOR_LABEL_BY_KEY = COLOR_DEFINITIONS.reduce((accumulator, definition) => {
  accumulator[definition.key] = definition.label
  return accumulator
}, {})

// RGB（0〜255）をHSLに変換する。戻り値は { hue: 0〜360, saturation: 0〜100, lightness: 0〜100 }
export function rgbToHsl(red, green, blue) {
  const normalizedRed = red / 255
  const normalizedGreen = green / 255
  const normalizedBlue = blue / 255

  const maxChannel = Math.max(normalizedRed, normalizedGreen, normalizedBlue)
  const minChannel = Math.min(normalizedRed, normalizedGreen, normalizedBlue)
  const delta = maxChannel - minChannel

  const lightness = (maxChannel + minChannel) / 2

  let hue = 0
  let saturation = 0

  if (delta !== 0) {
    saturation = lightness > 0.5
      ? delta / (2 - maxChannel - minChannel)
      : delta / (maxChannel + minChannel)

    switch (maxChannel) {
      case normalizedRed:
        hue = (normalizedGreen - normalizedBlue) / delta + (normalizedGreen < normalizedBlue ? 6 : 0)
        break
      case normalizedGreen:
        hue = (normalizedBlue - normalizedRed) / delta + 2
        break
      default:
        hue = (normalizedRed - normalizedGreen) / delta + 4
        break
    }
    hue *= 60
  }

  return {
    hue,
    saturation: saturation * 100,
    lightness: lightness * 100,
  }
}

// RGBを11色のいずれかのキーに分類する
export function classifyColor(red, green, blue) {
  const { hue, saturation, lightness } = rgbToHsl(red, green, blue)

  if (lightness < 12) return 'black'
  if (lightness > 88) return 'white'
  if (saturation < 15) return 'gray'

  if (hue < 15 || hue >= 345) return 'red'
  if (hue < 40) return 'orange'
  if (hue < 70) return 'yellow'
  if (hue < 155) return 'green'
  if (hue < 200) return 'cyan'
  if (hue < 255) return 'blue'
  if (hue < 290) return 'purple'
  return 'pink'
}
