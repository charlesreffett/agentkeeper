// Integrate each input sample across the overlapping 16 kHz output bins.
class Capture extends AudioWorkletProcessor {
  phase = 0
  sum = 0
  samples = []
  process(inputs) {
    const channels = inputs[0]
    if (!channels.length) return true
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0
      for (const channel of channels) sample += channel[i] / channels.length
      let remaining = 16000
      while (remaining > 0) {
        const width = Math.min(sampleRate - this.phase, remaining)
        this.sum += width * sample
        this.phase += width
        remaining -= width
        if (this.phase === sampleRate) {
          this.samples.push(Math.max(-32768, Math.min(32767, Math.round((this.sum * 32768) / sampleRate))))
          this.sum = this.phase = 0
          if (this.samples.length === 320) {
            this.port.postMessage(Int16Array.from(this.samples))
            this.samples = []
          }
        }
      }
    }
    return true
  }
}
registerProcessor('capture', Capture)
