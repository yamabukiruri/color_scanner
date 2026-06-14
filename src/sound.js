// 「ぽこ」というポップ音をWeb Audio APIでその場で合成する。外部音源は使わない。

let audioContext = null
let muted = false

// AudioContextを遅延生成する（最初の呼び出しはユーザー操作中が望ましい）
function getAudioContext() {
  if (typeof window === 'undefined') return null
  if (!audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return null
    audioContext = new AudioContextClass()
  }
  return audioContext
}

// スキャン開始などユーザー操作のタイミングで呼び、音を出せる状態にする
export function resumeAudio() {
  const context = getAudioContext()
  if (context && context.state === 'suspended') {
    context.resume()
  }
}

export function setMuted(value) {
  muted = value
}

export function isMuted() {
  return muted
}

// 「ぽこ」音を1回鳴らす。ピッチを少し揺らして、連続でも単調にならないようにする。
export function playPop() {
  if (muted) return
  const context = getAudioContext()
  if (!context) return

  const now = context.currentTime
  const oscillator = context.createOscillator()
  const gain = context.createGain()

  // 基音をランダムに散らして「ぽこぽこ」感を出す
  const baseFrequency = 420 + Math.random() * 480
  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(baseFrequency, now)
  // 音程をすばやく下げると「ぽこっ」とした丸い音になる
  oscillator.frequency.exponentialRampToValueAtTime(baseFrequency * 0.45, now + 0.07)

  // 速いアタックと短い減衰でポップ音にする
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14)

  oscillator.connect(gain)
  gain.connect(context.destination)
  oscillator.start(now)
  oscillator.stop(now + 0.16)
}
