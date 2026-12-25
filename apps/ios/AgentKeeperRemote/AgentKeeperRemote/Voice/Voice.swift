import AVFoundation
import MediaPlayer
import Speech
import SwiftUI

@MainActor protocol SpeechToTextEngine: AnyObject {
  func begin(_ result: @escaping (String, Bool) -> Void) async throws -> (AVAudioPCMBuffer) -> Void
  func finish()
  func cancel()
}

@MainActor final class SystemInput: SpeechToTextEngine {
  let request = SFSpeechAudioBufferRecognitionRequest()
  var task: SFSpeechRecognitionTask?
  func begin(_ result: @escaping (String, Bool) -> Void) async throws -> (AVAudioPCMBuffer) -> Void
  {
    let status = await withCheckedContinuation { c in
      SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
    }
    guard status == .authorized, let recognizer = SFSpeechRecognizer(),
      recognizer.supportsOnDeviceRecognition
    else {
      throw APIError.rejected(
        "On-device speech recognition is unavailable. Check language and permissions.")
    }
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    task = recognizer.recognitionTask(with: request) { response, error in
      DispatchQueue.main.async {
        if let response {
          result(response.bestTranscription.formattedString, response.isFinal)
        } else if error != nil {
          result("", true)
        }
      }
    }
    let bufferRequest = request
    return { bufferRequest.append($0) }
  }
  func finish() { request.endAudio() }
  func cancel() { task?.cancel() }
}

@MainActor final class DesktopInput: SpeechToTextEngine {
  let client: APIClient
  var result: ((String, Bool) -> Void)?
  var upload: Task<Void, Never>?
  // The input tap runs on the audio thread. Snapshot under the same lock
  // when finish() races the last callback.
  final class Recording {
    private var data = Data()
    private let lock = NSLock()
    func append(_ bytes: Data) {
      lock.withLock {
        if data.count + bytes.count <= 9_600_000 { data.append(bytes) }
      }
    }
    func snapshot() -> Data { lock.withLock { data } }
  }
  let recording = Recording()
  init(_ client: APIClient) { self.client = client }
  func begin(_ result: @escaping (String, Bool) -> Void) async throws -> (AVAudioPCMBuffer) -> Void
  {
    self.result = result
    let store = recording
    let format = AVAudioFormat(
      commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false)!
    var converter: AVAudioConverter?
    return { input in
      if converter == nil { converter = AVAudioConverter(from: input.format, to: format) }
      let count = Double(input.frameLength) * 16000 / input.format.sampleRate
      guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(count) + 32)
      else { return }
      var supplied = false
      _ = converter?.convert(to: output, error: nil) { _, status in
        status.pointee = supplied ? .noDataNow : .haveData
        if supplied { return nil }
        supplied = true
        return input
      }
      if let samples = output.int16ChannelData {
        store.append(Data(bytes: samples[0], count: Int(output.frameLength) * 2))
      }
    }
  }
  func finish() {
    let pcm = recording.snapshot()
    upload = Task {
      guard !Task.isCancelled else { return }
      let text = try? await client.transcribe(pcm)
      if !Task.isCancelled { result?(text ?? "", true) }
    }
  }
  func cancel() { upload?.cancel() }
}

enum VoiceAudioSession {
  static func activate(recording: Bool) throws {
    let session = AVAudioSession.sharedInstance()
    guard recording else {
      // The voice-chat mode plays at call volume and can pick the earpiece.
      try session.setCategory(.playback, mode: .spokenAudio)
      try session.setActive(true)
      return
    }
    try session.setCategory(
      .playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
    try session.setActive(true)
    // Override only the earpiece so headphones and Bluetooth keep their route.
    if session.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) {
      try session.overrideOutputAudioPort(.speaker)
    }
  }
}

@MainActor final class Dictation: ObservableObject {
  @Published var listening = false
  @Published var busy = false
  @Published var failure: String?
  private let audio = AVAudioEngine()
  private var engine: SpeechToTextEngine?
  private var generation = UUID()
  var continuous = false
  var bargeIn: (() -> Void)?
  var lastSpeech: Date?
  var monitor: Task<Void, Never>?
  func start(_ input: SpeechToTextEngine, result: @escaping (String, Bool) -> Void) async {
    guard !busy else { return }
    busy = true
    failure = nil
    engine = input
    let id = generation
    do {
      guard await AVAudioApplication.requestRecordPermission() else {
        throw APIError.rejected("Microphone access required.")
      }
      guard generation == id else { return }
      let receive = try await input.begin { [weak self] text, final in
        guard let self, self.generation == id else { return }
        if final { self.cancel() }
        if final && text.isEmpty {
          self.failure = "No transcript. Check voice settings."
        } else {
          result(text, final)
        }
      }
      guard generation == id else {
        input.cancel()
        return
      }
      try VoiceAudioSession.activate(recording: true)
      let node = audio.inputNode
      guard node.outputFormat(forBus: 0).sampleRate > 0 else {
        throw APIError.rejected("No microphone.")
      }
      lastSpeech = nil
      let listeningSince = Date()
      node.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in
        receive(buffer)
        guard let channel = buffer.floatChannelData?[0] else { return }
        let data = UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))
        if data.reduce(Float(0), { $0 + $1 * $1 }) > Float(data.count) * 0.0005 {
          Task { @MainActor in
            guard let self, self.generation == id, Date().timeIntervalSince(listeningSince) > 0.3
            else { return }
            if self.lastSpeech == nil { self.bargeIn?() }
            self.lastSpeech = Date()
          }
        }
      }
      monitor = Task { [weak self] in
        for _ in 0..<2900 {
          try? await Task.sleep(for: .milliseconds(100))
          guard !Task.isCancelled, let self, self.generation == id else { return }
          if self.continuous, let last = self.lastSpeech, Date().timeIntervalSince(last) > 1.2 {
            self.finish()
            return
          }
        }
        self?.finish()
      }
      listening = true
      try audio.start()
    } catch {
      if generation == id {
        failure = error.localizedDescription
        cancel()
      }
    }
  }
  func stop() {
    guard listening else { return }
    monitor?.cancel()
    audio.stop()
    audio.inputNode.removeTap(onBus: 0)
    listening = false
    if !continuous {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
  func finish() {
    stop()
    engine?.finish()
  }
  func cancel() {
    generation = UUID()
    stop()
    engine?.cancel()
    engine = nil
    busy = false
    bargeIn = nil
  }
}

@MainActor protocol TextToSpeechEngine {
  func speak(_ chunks: [String]) async throws
  func stop()
}

@MainActor final class SystemOutput: TextToSpeechEngine {
  let speaker = AVSpeechSynthesizer()
  func speak(_ chunks: [String]) async throws {
    try Task.checkCancellation()
    for chunk in chunks { speaker.speak(AVSpeechUtterance(string: chunk)) }
    try await Task.sleep(for: .milliseconds(150))
    while speaker.isSpeaking { try await Task.sleep(for: .milliseconds(80)) }
  }
  func stop() { speaker.stopSpeaking(at: .immediate) }
}

@MainActor final class DesktopOutput: TextToSpeechEngine {
  let client: APIClient
  var player: AVAudioPlayer?
  init(_ client: APIClient) { self.client = client }
  func speak(_ chunks: [String]) async throws {
    for chunk in chunks {
      for data in try await client.synthesize(chunk) {
        try Task.checkCancellation()
        let audio = try AVAudioPlayer(data: data)
        player = audio
        audio.play()
        while audio.isPlaying { try await Task.sleep(for: .milliseconds(80)) }
      }
    }
  }
  func stop() { player?.stop() }
}

@MainActor final class VoicePlayback: ObservableObject {
  var output: TextToSpeechEngine?
  var playback: Task<Void, Never>?
  @Published var speaking = false
  func play(
    _ engine: TextToSpeechEngine, chunks: [String], recording: Bool,
    done: @escaping (String?) -> Void
  ) {
    stop()
    output = engine
    speaking = true
    playback = Task {
      do {
        try Task.checkCancellation()
        try VoiceAudioSession.activate(recording: recording)
        try await engine.speak(chunks)
        guard !Task.isCancelled else { return }
        speaking = false
        done(nil)
      } catch {
        if !Task.isCancelled {
          speaking = false
          done(error.localizedDescription)
        }
      }
    }
  }
  func stop() {
    playback?.cancel()
    output?.stop()
    speaking = false
  }
  func indicator(_ on: Bool) {
    MPNowPlayingInfoCenter.default().nowPlayingInfo =
      on
      ? [
        MPMediaItemPropertyTitle: "AgentKeeper voice conversation",
        MPNowPlayingInfoPropertyPlaybackRate: 1.0,
      ] : nil
  }
}
