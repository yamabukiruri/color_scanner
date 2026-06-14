// 画面キャプチャ（getDisplayMedia）の映像と、アプリの音声（ぽこぽこ音）を合成して
// MediaRecorderで録画し、停止時にwebmをダウンロードする。外部ツール不要。

import { resumeAudio } from './sound.js'

let mediaRecorder = null
let recordedChunks = []
let displayStream = null

// 対応している中で良いコーデックを選ぶ
function pickMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  for (const type of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type
  }
  return 'video/webm'
}

// blobをダウンロードする
function downloadBlob(blob) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  anchor.download = `color-scanner-${stamp}.webm`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// 録画中かどうか
export function isRecording() {
  return mediaRecorder !== null && mediaRecorder.state !== 'inactive'
}

// 録画開始。onStop は停止時に呼ばれる。cropElement を渡すとその要素の範囲だけを録画する。
export async function startRecording(onStop, cropElement) {
  if (isRecording()) return true
  // 音声を出せる状態にしておく
  resumeAudio()

  // 現在のタブを優先し、タブの音声も一緒に取得する（映像と同じソース＝同期がズレない）。
  // 音声処理（ノイズ抑制・自動ゲイン・エコー除去）はオフにして、合成音が荒れないようにする。
  displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30 },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    preferCurrentTab: true,
  })

  const [videoTrack] = displayStream.getVideoTracks()

  // 対応ブラウザでは、指定要素（スライド枠）の範囲だけにクロップする
  if (cropElement && window.CropTarget && videoTrack && videoTrack.cropTo) {
    try {
      const cropTarget = await window.CropTarget.fromElement(cropElement)
      await videoTrack.cropTo(cropTarget)
    } catch {
      // 範囲クロップ非対応なら全体を録る
    }
  }

  // 映像＋音声が同じストリームに入っているので、そのまま録画すれば同期する。
  // ビットレートを上げて音質・画質を確保する。
  recordedChunks = []
  mediaRecorder = new MediaRecorder(displayStream, {
    mimeType: pickMimeType(),
    audioBitsPerSecond: 192000,
    videoBitsPerSecond: 8000000,
  })
  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) recordedChunks.push(event.data)
  }
  mediaRecorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType || 'video/webm' })
    downloadBlob(blob)
    if (displayStream) {
      displayStream.getTracks().forEach((track) => track.stop())
      displayStream = null
    }
    mediaRecorder = null
    if (onStop) onStop()
  }

  // ブラウザの「共有を停止」バーで止められたら録画も終了する
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => stopRecording())
  }

  mediaRecorder.start()
  return true
}

// 録画停止（onstopでダウンロードされる）
export function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop()
  }
}
